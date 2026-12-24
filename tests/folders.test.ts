import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import { isShareAddress, onNetwork, onNetworkMount } from '../src-electron/folders';

const MOUNTS = `/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse)
/dev/disk5s1 on /Volumes/USB (exfat, local, nodev, nosuid)
//dj@backup.example/music on /Volumes/share (smbfs, nodev, nosuid, mounted by dj)
backup.example:/export on /Volumes/my nfs (1) (nfs, nodev)`;

describe('is a folder on a network drive', () => {
  it('macOS: decided by the deepest mount point holding it', () => {
    expect(onNetworkMount('/Volumes/share', MOUNTS)).toBe(true);
    expect(onNetworkMount('/Volumes/share/DJ/House', MOUNTS)).toBe(true);
    expect(onNetworkMount('/Volumes/my nfs (1)/x', MOUNTS)).toBe(true);
    expect(onNetworkMount('/Volumes/shared', MOUNTS)).toBe(false);
    expect(onNetworkMount('/Volumes/USB/DJ', MOUNTS)).toBe(false);
    expect(onNetworkMount('/somewhere/Music/DJ', MOUNTS)).toBe(false);
  });
  it('Windows: a share address, not a drive letter', () => {
    expect(isShareAddress('\\\\backup\\music')).toBe(true);
    expect(isShareAddress('\\\\?\\UNC\\backup\\music')).toBe(true);
    expect(isShareAddress('\\\\?\\C:\\Music')).toBe(false);
    expect(isShareAddress('D:\\Music\\DJ')).toBe(false);
  });
  it('a folder on this computer is not', async () => { expect(await onNetwork(os.tmpdir())).toBe(false); });
  // The runner's own administrative share: a real network path without a second computer.
  it.runIf(process.platform === 'win32' && fs.existsSync('\\\\localhost\\C$'))('a real Windows share is', async () => {
    expect(await onNetwork('\\\\localhost\\C$\\Windows')).toBe(true);
  });
});
