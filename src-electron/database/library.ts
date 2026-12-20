import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DatabaseManager } from './index';
import { TrackRepository } from './tracks';
import { fileTag } from './fileTag';

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.aiff', '.aif', '.aac', '.ogg', '.opus', '.m4a']);
const MIN_FILE_SIZE_BYTES = 100 * 1024;

export interface ScanResult { found: number; added: number; removed: number; errors: string[] }

/** Audio files under `dir` (hidden folders skipped), at most `depth` levels down. */
export async function audioFiles(dir: string, depth = 20): Promise<string[]> {
  if (depth < 0) return [];
  const out: string[] = [];
  let entries: fs.Dirent[];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await audioFiles(full, depth - 1));
    else if (entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      try { if (fs.statSync(full).size >= MIN_FILE_SIZE_BYTES) out.push(full); } catch { /* unreadable */ }
    }
  }
  return out;
}

const isInside = (file: string, folder: string) => file.startsWith(folder.replace(/[\\/]+$/, '') + path.sep);

/**
 * Keeps the track table in step with the library folder: new files are added (as
 * `statusForNew`), tags and genres are re-read from every file, a file that moved
 * keeps its track (matched by content), and tracks whose file is gone are removed.
 */
/** The set tag and the genre a file's own tags carry (music-metadata 13 names the lists in the plural). */
export function setTagAndGenre(common: { grouping?: string; comments?: unknown; genres?: string[] }): { grouping: string | null; genre: string | null } {
  return {
    grouping: fileTag({ grouping: common.grouping, comment: common.comments }),
    genre: (common.genres?.[0] ?? '').trim() || null,
  };
}

export class LibraryManager {
  private trackRepo: TrackRepository;

  constructor(private db: DatabaseManager) {
    this.trackRepo = new TrackRepository(db);
  }

  async scan(folder: string, statusForNew: 'new' | 'kept'): Promise<ScanResult> {
    const result: ScanResult = { found: 0, added: 0, removed: 0, errors: [] };
    const root = path.resolve(folder);
    if (!fs.existsSync(root)) { result.errors.push(`The library folder ${root} is not there.`); return result; }
    const mm: typeof import('music-metadata') = require('music-metadata');
    const files = await audioFiles(root);
    result.found = files.length;
    const onDisk = new Set(files);

    for (const file of files) {
      try {
        const metadata = await mm.parseFile(file, { duration: true });
        const { grouping, genre } = setTagAndGenre(metadata.common);
        let existing = await this.db.get<{ track_id: string }>('SELECT track_id FROM tracks WHERE file_path = ?', [file]);
        if (!existing) {
          // Not known at this path: the same audio at a path that no longer exists is a moved file.
          const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
          const moved = await this.db.all<{ track_id: string; file_path: string }>('SELECT track_id, file_path FROM tracks WHERE file_sha256 = ?', [sha256]);
          const gone = moved.find(m => !onDisk.has(m.file_path) && !fs.existsSync(m.file_path));
          if (gone) {
            await this.db.run('UPDATE tracks SET file_path = ? WHERE track_id = ?', [file, gone.track_id]);
            existing = gone;
          } else {
            const bitrate = metadata.format.bitrate ?? 0;
            const trackId = await this.trackRepo.insertTrack({
              title: metadata.common.title ?? path.basename(file, path.extname(file)),
              artist: metadata.common.artist ?? 'Unknown Artist',
              album: metadata.common.album,
              year: metadata.common.year,
              file_path: file,
              file_sha256: sha256,
              duration_ms: Math.round((metadata.format.duration ?? 0) * 1000),
              file_format: path.extname(file).slice(1).toLowerCase(),
              bitrate: Math.round(bitrate),
              sample_rate: metadata.format.sampleRate,
              grouping,
              status: statusForNew,
            });
            await this.trackRepo.setGenre(trackId, genre);
            result.added++;
            continue;
          }
        }
        await this.db.run('UPDATE tracks SET grouping = ?, title = COALESCE(?, title), artist = COALESCE(?, artist) WHERE track_id = ?',
          [grouping, metadata.common.title ?? null, metadata.common.artist ?? null, existing.track_id]);
        await this.trackRepo.setGenre(existing.track_id, genre);
      } catch (e: any) {
        if (e?.code === 'ENOENT') continue;    // removed while scanning
        result.errors.push(`${path.basename(file)}: ${e?.message ?? e}`);
      }
    }

    // Tracks of this library whose file is gone (removed in Finder, or dropped elsewhere).
    const known = await this.db.all<{ track_id: string; file_path: string }>('SELECT track_id, file_path FROM tracks');
    for (const t of known) {
      if (isInside(t.file_path, root) && !onDisk.has(t.file_path) && !fs.existsSync(t.file_path)) {
        await this.trackRepo.deleteTrack(t.track_id);
        result.removed++;
      }
    }
    return result;
  }
}
