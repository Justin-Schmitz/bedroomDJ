import axios from 'axios';
import { DatabaseManager } from './index';

/** The analysis engine listens here (fixed in its build). */
export const SIDECAR_URL = 'http://127.0.0.1:7433';

/** Tempo, key and energy for each track, from the analysis engine's /analyze step. */
export class AnalysisManager {
  constructor(private db: DatabaseManager, private apiKey: string) { }

  /** Resolves once the engine answers with our key; throws if it does not within `seconds`. */
  async waitForSidecar(seconds = 60): Promise<void> {
    let last = 'no answer';
    for (let i = 0; i < seconds; i++) {
      try {
        const res = await axios.get(`${SIDECAR_URL}/health`, { headers: { 'X-API-Key': this.apiKey }, timeout: 3000 });
        if (res.data?.status === 'ok') return;
      } catch (e: any) {
        // Another app's engine on the same port answers, but refuses our key.
        last = e?.response?.status === 401 || e?.response?.status === 403 ? 'in use by another app' : (e?.code ?? e?.message ?? 'no answer');
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    console.error(`[bedroomDJ] the analysis engine did not start: ${last}`);
    throw new Error(last === 'in use by another app'
      ? 'Tempo and key are off because AI DJ is open. Quit AI DJ, then reopen bedroomDJ.'
      : 'Tempo and key are not working. Reopen bedroomDJ to try again.');
  }

  async analyzeTrack(trackId: string): Promise<boolean> {
    const track = await this.db.get<{ file_path: string }>('SELECT file_path FROM tracks WHERE track_id = ?', [trackId]);
    if (!track) return false;
    try {
      const response = await axios.post(`${SIDECAR_URL}/analyze`, { file_path: track.file_path },
        // One track normally takes seconds; allow for queueing behind other analyses.
        { headers: { 'X-API-Key': this.apiKey }, timeout: 180000 });
      const { features, embedding } = response.data;

      await this.db.run(`
        INSERT OR REPLACE INTO audio_features
          (track_id, bpm, bpm_confidence, key_camelot, key_name, key_confidence,
           energy, danceability, loudness_lufs, intro_end_ms, drop_start_ms, outro_start_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
        trackId, features.bpm ?? null, features.bpm_confidence ?? null, features.key_camelot ?? null,
        features.key_name ?? null, features.key_confidence ?? null, features.energy ?? null,
        features.danceability ?? null, features.loudness_lufs ?? null, features.intro_end_ms ?? null,
        features.drop_start_ms ?? null, features.outro_start_ms ?? null,
      ]);
      // Keep the beat grid's tempo when the track already has one (re-running this step
      // must not bring back its less accurate estimate).
      await this.db.run(`UPDATE audio_features SET bpm = (SELECT s.bpm FROM track_structure s WHERE s.track_id = ?)
        WHERE track_id = ? AND EXISTS (SELECT 1 FROM track_structure s WHERE s.track_id = ? AND s.bpm > 0)`, [trackId, trackId, trackId]);

      if (Array.isArray(embedding) && embedding.length === 512 && embedding.some((v: number) => v !== 0)) {
        await this.db.run('INSERT OR REPLACE INTO embeddings (track_id, embedding_json, updated_at) VALUES (?, ?, ?)',
          [trackId, JSON.stringify(embedding.map((v: number) => Math.round(v * 1e5) / 1e5)), new Date().toISOString()]);
      }
      await this.db.run('UPDATE tracks SET is_analyzed = 1, analyzed_at = ? WHERE track_id = ?', [new Date().toISOString(), trackId]);
      return true;
    } catch (e: any) {
      const msg = e.response?.data ? JSON.stringify(e.response.data) : (e as Error).message ?? String(e);
      console.error(`[Analysis] ${track.file_path}:`, msg);
      await this.db.run('UPDATE tracks SET is_analyzed = -1 WHERE track_id = ?', [trackId]);
      return false;
    }
  }

  /** Analyses every waiting track, `concurrency` at a time; `onEach` runs after each one. */
  async runQueue(concurrency: number, onEach: () => void): Promise<void> {
    for (; ;) {
      const waiting = await this.db.all<{ track_id: string }>('SELECT track_id FROM tracks WHERE is_analyzed = 0 LIMIT 20');
      if (!waiting.length) return;
      for (let i = 0; i < waiting.length; i += concurrency) {
        await Promise.all(waiting.slice(i, i + concurrency).map(t => this.analyzeTrack(t.track_id)));
        onEach();
      }
    }
  }
}
