import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const NETWORK_TYPES = new Set(['smbfs', 'afpfs', 'nfs', 'webdav', 'cifs', 'ftp']);

/** From the output of macOS's `mount`: is `folder` on a network share? The deepest mount point holding it decides. */
export function onNetworkMount(folder: string, mountOutput: string): boolean {
  let at = '', type = '';
  for (const line of mountOutput.split('\n')) {
    const m = /^.* on (\/.*) \((\w+)[,)]/.exec(line);
    if (!m) continue;
    const inside = m[1] === '/' || folder === m[1] || folder.startsWith(`${m[1]}/`);
    if (inside && m[1].length > at.length) { at = m[1]; type = m[2]; }
  }
  return NETWORK_TYPES.has(type);
}

/** `\\server\share\...`, which is also what a mapped drive letter resolves to. */
export const isShareAddress = (folder: string) => /^(\\\\|\/\/)(?![?.][\\/])[^\\/]/.test(folder) || /^\\\\\?\\UNC\\/i.test(folder);

/** Is the folder on a network drive? False when it cannot be told. */
export async function onNetwork(folder: string, platform = process.platform): Promise<boolean> {
  let real = path.resolve(folder);
  try { real = fs.realpathSync.native(real); } catch { /* not there: judge it by its name */ }
  if (platform === 'win32') return isShareAddress(folder) || isShareAddress(real);
  return new Promise(resolve => execFile('/sbin/mount', { timeout: 5000 }, (err, out) => resolve(!err && onNetworkMount(real, out))));
}
