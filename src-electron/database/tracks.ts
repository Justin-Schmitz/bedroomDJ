import * as crypto from 'crypto';
import { DatabaseManager } from './index';
import { Track } from '../../src/types';
import { Facet, LibraryFacets, LibraryQuery, buildFacetQueries, buildTrackQuery, sortCamelot } from './libraryQuery';

export interface NewTrack {
  title: string;
  artist: string;
  album?: string;
  year?: number;
  file_path: string;
  file_sha256?: string;
  duration_ms?: number;
  file_format?: string;
  bitrate?: number;
  sample_rate?: number;
  /** The file's set tag (Grouping, else a plain comment). */
  grouping?: string | null;
  status: 'new' | 'kept';
}

export class TrackRepository {
  constructor(private db: DatabaseManager) { }

  async insertTrack(track: NewTrack): Promise<string> {
    const trackId = crypto.randomUUID();
    await this.db.run(`
      INSERT INTO tracks
        (track_id, title, artist, album, year, file_path, file_sha256,
         duration_ms, file_format, bitrate, sample_rate, grouping, status, is_analyzed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, [
      trackId, track.title, track.artist, track.album ?? null, track.year ?? null, track.file_path,
      track.file_sha256 ?? null, track.duration_ms ?? null, track.file_format ?? null,
      track.bitrate ?? null, track.sample_rate ?? null, track.grouping ?? null, track.status,
    ]);
    return trackId;
  }

  async getTrack(trackId: string): Promise<Track | undefined> {
    return this.db.get<Track>('SELECT * FROM tracks WHERE track_id = ?', [trackId]);
  }

  /** The genre the file's own tag gives (written by the tagging step); null clears it. */
  async setGenre(trackId: string, genre: string | null): Promise<void> {
    await this.db.run(`INSERT INTO classifications (track_id, genre_primary) VALUES (?, ?)
      ON CONFLICT(track_id) DO UPDATE SET genre_primary = excluded.genre_primary`, [trackId, genre]);
  }

  /** The file tags in the library, with how many tracks carry each. */
  async getFileTags(): Promise<Facet[]> {
    return this.db.all<Facet>(
      `SELECT grouping AS value, COUNT(*) AS count FROM tracks
       WHERE grouping IS NOT NULL AND grouping != '' GROUP BY grouping ORDER BY grouping`);
  }

  /** Combined search + filters, the track list's single query. */
  async queryTracks(q: LibraryQuery): Promise<Track[]> {
    const { sql, params } = buildTrackQuery(q);
    return this.db.all<Track>(sql, params as any[]);
  }

  /** Live facets: genres, tags and keys actually in the library (counts honour the other filters). */
  async getFacets(q: LibraryQuery = {}): Promise<LibraryFacets> {
    const f = buildFacetQueries(q);
    const total = await this.db.get<{ n: number }>(f.total.sql, f.total.params as any[]);
    const matched = await this.db.get<{ n: number }>(f.matched.sql, f.matched.params as any[]);
    const genres = await this.db.all<Facet>(f.genres.sql, f.genres.params as any[]);
    const tags = await this.db.all<Facet>(f.tags.sql, f.tags.params as any[]);
    const keys = await this.db.all<Facet>(f.keys.sql, f.keys.params as any[]);
    const b = await this.db.get<{ bmin: number | null; bmax: number | null; emin: number | null; emax: number | null }>(f.bounds.sql, f.bounds.params as any[]);
    return {
      total: total?.n ?? 0,
      matched: matched?.n ?? 0,
      genres,
      tags,
      keys: sortCamelot(keys),
      bpm: b?.bmin != null && b.bmax != null ? { min: Math.floor(b.bmin), max: Math.ceil(b.bmax) } : null,
      energy: b?.emin != null && b.emax != null ? { min: b.emin, max: b.emax } : null,
    };
  }

  async deleteTrack(trackId: string): Promise<void> {
    await this.db.run('DELETE FROM tracks WHERE track_id = ?', [trackId]);
  }
}
