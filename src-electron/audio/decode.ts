import { spawn } from 'child_process';
import * as os from 'os';
import { ffmpegPath } from './ffmpeg';

/** Decode the first `durationMs` of a file as interleaved stereo Float32 at `sr` Hz. */
export function decodeAudio(file: string, durationMs: number, sr: number): Promise<Float32Array> {
    const args = ['-v', 'error', '-t', (durationMs / 1000).toFixed(4), '-i', file,
        '-af', `aresample=${sr}`, '-ac', '2', '-ar', String(sr), '-f', 'f32le', 'pipe:1'];
    return new Promise((resolve, reject) => {
        const proc = spawn(ffmpegPath(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
        if (proc.pid) try { os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
        const chunks: Buffer[] = [];
        let err = '';
        proc.stdout.on('data', (d: Buffer) => chunks.push(d));
        proc.stderr.on('data', (d: Buffer) => { err += d.toString(); });
        proc.on('error', reject);
        proc.on('close', code => {
            if (code !== 0) return reject(new Error(`ffmpeg decode failed (${code}): ${err.slice(-300)}`));
            const buf = Buffer.concat(chunks);
            resolve(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~7))));
        });
    });
}
