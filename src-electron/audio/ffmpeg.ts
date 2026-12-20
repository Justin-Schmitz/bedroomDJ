/**
 * Which FFmpeg the app runs. It is only used to decode audio for the mixability
 * measurement; the download step (yt-dlp) finds the same one for itself.
 *
 * Order: BDJ_FFMPEG (the copy the app ships, set at start, or an explicit binary), Homebrew's usual places (an app started
 * from the Dock does not get the shell's PATH), then `ffmpeg` on PATH.
 */
import * as fs from 'fs';

const USUAL = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'];
let resolved: string | null = null;

export function ffmpegPath(env = process.env): string {
    if (env.BDJ_FFMPEG) return env.BDJ_FFMPEG;
    if (resolved) return resolved;
    resolved = USUAL.find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } }) ?? 'ffmpeg';
    return resolved;
}
