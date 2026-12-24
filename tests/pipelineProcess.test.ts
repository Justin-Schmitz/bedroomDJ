import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { Pipeline } from '../src-electron/pipeline';
import { program, pythonIn } from '../src-electron/platform';

const vendor = path.resolve(__dirname, '../vendor');
let pipeline: Pipeline | null = null, root = '';
afterEach(async () => {
  pipeline?.stop(); pipeline = null;
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

const answers = (port: number) => new Promise<boolean>(resolve => {
  const req = http.get({ host: '127.0.0.1', port, path: '/nothing', timeout: 1000 }, res => { res.resume(); resolve(true); });
  req.on('error', () => resolve(false)); req.on('timeout', () => req.destroy());
});

describe('the download and tagging helper as a process', () => {
  it('starts, takes new settings, and is really gone after stop', async () => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bdj-pipe-')));
    const music = path.join(root, 'My Music'), down = path.join(root, 'down'), back = path.join(root, 'Bäckup');
    fs.mkdirSync(back);
    pipeline = new Pipeline(path.resolve(__dirname, '../pipeline'), path.join(root, 'data'), pythonIn(path.join(vendor, 'python')), path.join(vendor, 'tools'));
    expect(pipeline.configured()).toBe(false);
    await pipeline.start();
    const form = await pipeline.call('settings_get');
    expect(form.exists).toBe(false);
    const saved = await pipeline.saveSettings({ ...form, library: music, downloads: down, backup: back });
    expect(saved.output).toBe('Settings saved.');
    expect(pipeline.configured()).toBe(true);
    const status = await pipeline.call('status');        // answered by the restarted server
    expect([status.backup_set, status.nas, status.archive]).toEqual([true, true, back]);
    expect(fs.existsSync(music)).toBe(true);
    // A second save restarts it again; the settings round trip leaves the rest alone.
    const again = await pipeline.call('settings_get');
    await pipeline.saveSettings({ ...again, backup: '' });
    const after = await pipeline.call('settings_get');
    expect({ ...after, problems: 0 }).toEqual({ ...again, backup: '', problems: 0 });
    const port = (pipeline as unknown as { port: number }).port;
    expect(await answers(port)).toBe(true);
    pipeline.stop();
    for (let i = 0; i < 50 && await answers(port); i++) await new Promise(r => setTimeout(r, 100));
    expect(await answers(port)).toBe(false);
  }, 60_000);

  it('program names per system', () => {
    expect([program('ffmpeg', true), program('ffmpeg', false)]).toEqual(['ffmpeg.exe', 'ffmpeg']);
    expect(pythonIn('x', true)).toMatch(/^x[\\/]python\.exe$/);
    expect(pythonIn('x', false)).toMatch(/^x[\\/]bin[\\/]python3$/);
  });
});
