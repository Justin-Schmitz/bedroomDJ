import * as crypto from 'crypto';
import { DatabaseManager } from '../database/index';
import { Playlist, PlaylistTrack, SetParams, Track } from '../../src/types';
import { buildEnergyCurve } from './energy';
import { buildSet, buildWideSet, SetCandidate, GridQuality } from './setBuilder';
import { planMix, MixTrackInput } from '../audio/mixPlan';

/**
 * Builds a set from the analysed tracks (optionally only those with one tag) and stores it.
 * Tempo, grid and cues come from the beat analysis; the order comes from setBuilder.
 */
export class SetSequencer {
  constructor(private db: DatabaseManager) { }

  async generate(params: SetParams): Promise<Playlist> {
    const minRating = Math.max(0, Math.min(5, Math.round(params.min_rating ?? 0)));
    const where = ['s.bpm > 0'], args: unknown[] = [];
    if (params.tag) { where.push('t.grouping = ?'); args.push(params.tag); }
    if (minRating > 0) { where.push('t.rating >= ?'); args.push(minRating); }
    const rows = await this.db.all<any>(`
      SELECT t.*, s.bpm AS grid_bpm, s.duration_ms AS grid_duration_ms, s.downbeats_json, s.backend_json,
             f.key_camelot, f.energy, c.genre_primary, e.embedding_json,
             m.gaps AS mix_gaps, m.silence_ratio AS mix_silence, m.quiet_ratio AS mix_quiet, m.bass_ratio AS mix_bass, m.audible_end_ms,
             (SELECT position_ms FROM hot_cues h WHERE h.track_id = t.track_id AND h.slot = 0) AS cue_intro,
             (SELECT position_ms FROM hot_cues h WHERE h.track_id = t.track_id AND h.slot = 1) AS cue_beat,
             (SELECT position_ms FROM hot_cues h WHERE h.track_id = t.track_id AND h.slot = 7) AS cue_outro
      FROM tracks t
      JOIN track_structure s ON s.track_id = t.track_id
      LEFT JOIN audio_features f ON f.track_id = t.track_id
      LEFT JOIN classifications c ON c.track_id = t.track_id
      LEFT JOIN embeddings e ON e.track_id = t.track_id
      LEFT JOIN track_mixability m ON m.track_id = t.track_id
      WHERE ${where.join(' AND ')}`, args as any[]);

    // How many tracks the same filters match before analysis: says what is still missing.
    const matching = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM tracks t WHERE 1 = 1 ${params.tag ? 'AND t.grouping = ?' : ''} ${minRating > 0 ? 'AND t.rating >= ?' : ''}`,
      [...(params.tag ? [params.tag] : []), ...(minRating > 0 ? [minRating] : [])]);
    const waiting = (matching?.n ?? 0) - rows.length;
    const scope = `${params.tag ? ` tagged "${params.tag}"` : ''}${minRating > 0 ? ` rated ${minRating}+ stars` : ''}`;
    if (rows.length < (params.use_all_tracks ? 1 : 2)) {
      throw new Error(`Only ${rows.length} analysed track${rows.length === 1 ? '' : 's'}${scope}.${waiting > 0 ? ` ${waiting} more ${waiting === 1 ? 'is' : 'are'} still waiting for analysis.` : ''}`);
    }

    const parse = <T,>(j: string | null, d: T): T => { try { return j ? JSON.parse(j) : d; } catch { return d; } };
    const byId = new Map<string, any>();
    const candidates: SetCandidate[] = rows.map(r => {
      byId.set(r.track_id, r);
      const backend = parse<any>(r.backend_json, {});
      const grid: GridQuality | null = backend?.grid
        ? { lock: backend.grid.lock ?? null, regular: !!backend.grid.regular, sharpness: backend.grid.sharpness ?? null, agreement: backend.grid.agreement ?? null } : null;
      const duration = r.grid_duration_ms || r.duration_ms;
      return {
        id: r.track_id, title: r.title, bpm: r.grid_bpm, key: r.key_camelot ?? null, energy: r.energy ?? null,
        durationMs: duration, mixInMs: r.cue_intro ?? 0, mixOutMs: r.cue_outro ?? duration * 0.8, beatMs: r.cue_beat ?? null,
        grid, embedding: parse<number[] | null>(r.embedding_json, null),
        mix: r.mix_gaps == null ? null : { gaps: r.mix_gaps, silenceRatio: r.mix_silence, quietRatio: r.mix_quiet, bassRatio: r.mix_bass },
      };
    });

    const energyCurve = buildEnergyCurve(params.mood_arc, params.duration_minutes);
    const minutes = Math.max(1, energyCurve.length);
    const toInput = (c: SetCandidate): MixTrackInput => {
      const r = byId.get(c.id);
      return {
        title: r.title, artist: r.artist, file_path: r.file_path, duration_ms: c.durationMs, bpm: c.bpm,
        first_downbeat_ms: parse<number[]>(r.downbeats_json, []).find(d => d >= 0),
        mix_in_ms: c.mixInMs, mix_out_ms: c.mixOutMs, beat_in_ms: r.cue_beat ?? undefined, transition_ms: 0,
        audible_end_ms: r.audible_end_ms ?? undefined,
      };
    };
    const set = params.use_all_tracks ? buildWideSet(candidates) : buildSet(candidates, {
      // The length of the set as it would be mixed (overlapping transitions, intros skipped to the drop).
      lengthOf: ts => planMix(ts.map(toInput)).totalMs,
      durationMs: params.duration_minutes * 60_000,
      energyTarget: f => energyCurve[Math.min(minutes - 1, Math.round(f * (minutes - 1)))] ?? 0.7,
    });

    const plan = planMix(set.tracks.map(toInput));
    const tracks: PlaylistTrack[] = set.tracks.map((c, i) => ({
      position: i + 1,
      track: { ...byId.get(c.id), bpm: c.bpm } as Track,
      cue_in_ms: plan.tracks[i].srcStartMs,
      cue_out_ms: Math.round(plan.tracks[i].srcEndMs),
    }));

    const playlistId = crypto.randomUUID();
    const now = new Date().toISOString();
    const totalMs = Math.round(params.use_all_tracks ? set.tracks.reduce((sum, c) => sum + c.durationMs, 0) : plan.totalMs);
    // One stored set per name: building again replaces the last one.
    await this.db.run('DELETE FROM playlists WHERE name = ?', [params.name]);
    await this.db.run(`INSERT INTO playlists (playlist_id, name, energy_arc, total_duration_ms, track_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [playlistId, params.name, params.mood_arc, totalMs, tracks.length, now, now]);
    for (const pt of tracks) {
      await this.db.run(`INSERT INTO playlist_tracks (playlist_id, track_id, position, cue_in_ms, cue_out_ms) VALUES (?, ?, ?, ?, ?)`,
        [playlistId, pt.track.track_id, pt.position, pt.cue_in_ms, pt.cue_out_ms]);
    }
    const notes = params.use_all_tracks
      ? [`All ${tracks.length} tracks${scope}`, ...set.notes]
      : [`${tracks.length} tracks at ${plan.masterBpm.toFixed(1)} BPM (window ${set.window[0].toFixed(1)}–${set.window[1].toFixed(1)})`, ...set.notes];
    if (waiting > 0) notes.push(`${waiting} track${waiting === 1 ? '' : 's'}${scope} left out: not analysed yet`);
    return { playlist_id: playlistId, name: params.name, total_duration_ms: totalMs, track_count: tracks.length, energy_arc: params.mood_arc, tracks, created_at: now, notes };
  }

  async load(playlistId: string): Promise<Playlist | null> {
    const pl = await this.db.get<any>('SELECT * FROM playlists WHERE playlist_id = ?', [playlistId]);
    if (!pl) return null;
    const rows = await this.db.all<any>(`
      SELECT pt.position, pt.cue_in_ms, pt.cue_out_ms, t.*, f.bpm, f.key_camelot, f.energy, c.genre_primary
      FROM playlist_tracks pt
      JOIN tracks t ON pt.track_id = t.track_id
      LEFT JOIN audio_features f ON t.track_id = f.track_id
      LEFT JOIN classifications c ON t.track_id = c.track_id
      WHERE pt.playlist_id = ? ORDER BY pt.position ASC`, [playlistId]);
    return { ...pl, tracks: rows.map(row => ({ position: row.position, track: row as Track, cue_in_ms: row.cue_in_ms, cue_out_ms: row.cue_out_ms })) };
  }
}
