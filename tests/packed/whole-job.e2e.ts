/**
 * The whole job with the parts the app ships: a link in, a set out. The "playlist" is one audio
 * file on a local web server, so yt-dlp, FFmpeg, tagging, filing, the analysis engine and the
 * export all run for real without YouTube.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import { cleanUp, readSettings, Running, Sandbox, sandbox, start } from '../e2e/harness';
import { button, inMain, shot } from '../e2e/welcome';

const WINDOWS = process.platform === 'win32';
const resources = !process.env.BDJ_APP ? path.resolve(__dirname, '../../vendor')
  : WINDOWS ? path.join(path.dirname(process.env.BDJ_APP), 'resources') : path.resolve(path.dirname(process.env.BDJ_APP), '../Resources');
const ffmpeg = path.join(resources, 'tools', WINDOWS ? 'ffmpeg.exe' : 'ffmpeg');

let box: Sandbox, run: Running | null = null, server: http.Server | null = null;
beforeEach(() => { box = sandbox(); });
afterEach(async () => { await run?.close(); run = null; server?.close(); cleanUp(box); });

/** A minute and a half of kick, hat and bass at `bpm`. */
function beat(file: string, bpm: number, bass: number, extra: string[] = []): void {
  const p = 60 / bpm;
  const expr = `0.8*sin(2*PI*(50+90*exp(-30*mod(t,${p})))*mod(t,${p}))*exp(-7*mod(t,${p}))`
    + `+0.12*(random(0)*2-1)*exp(-60*mod(t+${p / 2},${p}))+0.15*sin(2*PI*${bass}*t)*gte(mod(t,${p}),${p / 4})`;
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=44100:d=90`, ...extra, file]);
}
const listening = (port: number) => new Promise<boolean>(resolve => {
  const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});

describe('from a link to an exported set', () => {
  it('downloads, tags, files, analyses, builds and exports', async () => {
    expect(await listening(7433), 'the engine port is taken: AI DJ or bedroomDJ is open').toBe(false);
    const library = path.join(box.home, 'Music', 'DJ'), out = path.join(box.root, 'out'), web = path.join(box.root, 'web');
    fs.mkdirSync(path.join(library, 'House'), { recursive: true }); fs.mkdirSync(web);
    beat(path.join(library, 'House', 'Nobody - Already Here.mp3'), 126, 55, ['-b:a', '192k', '-metadata', 'artist=Nobody', '-metadata', 'title=Already Here', '-metadata', 'genre=House']);
    beat(path.join(web, 'song.wav'), 124, 49);
    const song = fs.readFileSync(path.join(web, 'song.wav'));
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': song.length });
      if (req.method === 'HEAD') res.end(); else res.end(song);
    });
    await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
    const link = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/Zzyx%20Tester%20-%20Fr%C3%BChling.wav`;

    run = await start(box, { engine: true, env: { BDJ_AUTOMATION_EXPORT_DIR: out } }); const { page } = run;
    await page.getByRole('heading', { name: 'Do you have a backup?' }).waitFor({ timeout: 120_000 });
    await button(page, 'Skip').click(); await inMain(page);
    expect(readSettings(box.settings).folders.backup).toBe('');

    await page.getByPlaceholder('Paste a YouTube or Spotify link or playlist').fill(link);
    await page.getByPlaceholder('tag', { exact: true }).fill('Test Batch');
    await button(page, 'Get').click();
    const files = () => fs.readdirSync(library, { recursive: true }).map(String).filter(f => f.endsWith('.mp3'));
    try { await expect.poll(() => files().length, { timeout: 180_000, interval: 1000 }).toBe(2); } catch (e) {
      console.error(await page.evaluate(() => (window as any).bdj.invoke('get:job'))); throw e;
    }
    // Every track analysed: a tempo in its row, and the "Analysing" line gone.
    await button(page, 'All 2').click();
    const row = page.getByRole('row').filter({ hasText: 'test_batch' });
    await row.waitFor();
    const started = Date.now();
    await expect.poll(() => page.evaluate(async () => (await (window as any).bdj.invoke('library:query', {})).filter((t: any) => t.has_grid).length),
      { timeout: 600_000, interval: 2000 }).toBe(2);
    console.log(`analysed in ${Math.round((Date.now() - started) / 1000)} s`);
    const list = await page.evaluate(() => (window as any).bdj.invoke('library:query', {}));
    const got = list.find((t: any) => t.grouping === 'test_batch'), had = list.find((t: any) => t.title === 'Already Here');
    console.log([got, had].map(t => `${t.artist} - ${t.title}: ${t.bpm} ${t.key_camelot} (${path.relative(library, t.file_path)})`).join('\n'));
    expect(Math.abs(got.bpm - 124)).toBeLessThan(1);
    expect(Math.abs(had.bpm - 126)).toBeLessThan(1);
    expect(got.status).toBe('new');
    expect(`${got.artist} ${got.title}`).toContain('Frühling');
    await shot(page, 'packed-library');

    await button(page, 'Build set').click();
    await page.getByText(/^2 tracks/).waitFor();
    await button(page, 'Rekordbox XML').click(); await page.getByText(/Saved/).waitFor();
    await button(page, 'M3U').click();
    await expect.poll(() => fs.readdirSync(out).length).toBe(2);
    const xml = fs.readFileSync(path.join(out, fs.readdirSync(out).find(f => f.endsWith('.xml'))!), 'utf-8');
    expect(xml.match(/<TEMPO /g)).toHaveLength(2);
    expect(xml.match(/<POSITION_MARK /g)!.length).toBeGreaterThan(1);
    // The addresses in the export lead back to the files.
    for (const [, at] of xml.matchAll(/Location="file:\/\/localhost\/([^"]+)"/g)) expect(fs.existsSync((WINDOWS ? '' : '/') + decodeURIComponent(at))).toBe(true);
    await shot(page, 'packed-set');

    // Closing the app stops the engine too.
    await run.close(); run = null;
    await expect.poll(() => listening(7433), { timeout: 15_000 }).toBe(false);
  });
});
