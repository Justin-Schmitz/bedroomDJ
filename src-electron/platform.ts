/** The few things that differ between macOS and Windows for the programs the app ships. */
import { ChildProcess, spawnSync } from 'child_process';
import * as path from 'path';

export const WINDOWS = process.platform === 'win32';

/** A shipped program's file name. */
export const program = (name: string, windows = WINDOWS) => (windows ? `${name}.exe` : name);

/** Where the shipped Python sits inside its folder. */
export const pythonIn = (folder: string, windows = WINDOWS) => (windows ? path.join(folder, 'python.exe') : path.join(folder, 'bin', 'python3'));

/**
 * Stops a helper. On macOS SIGTERM lets it stop what it started. Windows has no such signal and
 * leaves a stopped program's children running, so there the whole tree goes.
 */
export function stopProgram(proc: ChildProcess | null): void {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  if (WINDOWS) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10_000 });
  else proc.kill('SIGTERM');
}
