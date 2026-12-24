import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { cleanUp, makeTrack, Running, Sandbox, sandbox, start } from './harness';
import { button, inMain, shot } from './welcome';

const WINDOWS = process.platform === 'win32';
let box: Sandbox, run: Running | null = null;
beforeEach(() => { box = sandbox(); });
afterEach(async () => { await run?.close(); run = null; cleanUp(box); });

describe('tracks in the library', () => {
  it('a genre change moves the file once, and a drop takes it away', async () => {
    const lib = path.join(box.root, 'lib'), backup = path.join(box.root, 'backup');
    const file = path.join('Dance', 'HOUSE', 'Nobody - Bin Me.mp3'), moved = path.join('Dance', 'TECHNO', 'Nobody - Bin Me.mp3');
    for (const root of [lib, backup]) {
      makeTrack(path.join(root, file), { artist: 'Nobody', title: 'Bin Me', genre: 'House', tag: 'summer_party' });
      makeTrack(path.join(root, 'Dance', 'HOUSE', 'Nobody - Stay.mp3'), { artist: 'Nobody', title: 'Stay', genre: 'House', tag: 'summer_party' });
    }
    fs.mkdirSync(path.dirname(box.settings), { recursive: true });
    fs.writeFileSync(box.settings, `[folders]\nlibrary = ${lib}\ndownloads = ${path.join(box.root, 'down')}\nbackup = ${backup}\n[opendj]\nmonth_lists = no\n[genres]\nHouse = Dance/HOUSE\nTechno = Dance/TECHNO\n`);

    // On a Windows runner this is the real Recycle Bin; elsewhere never the real Trash.
    run = await start(box, { recycleBin: WINDOWS }); const { page } = run;
    await inMain(page);
    const row = page.getByRole('row').filter({ hasText: 'Bin Me' });
    await row.waitFor(); await shot(page, 'library');
    if (WINDOWS) {                                                               // the smallest window still shows track names
      await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 700));
      await expect.poll(async () => (await page.getByRole('columnheader', { name: 'Track' }).boundingBox())!.width).toBeGreaterThan(200);
      await shot(page, 'library-small-window');
    }
    expect(await page.getByRole('row').count()).toBe(3);                         // the header and two tracks

    await row.getByLabel('Genre').selectOption('Techno');
    await expect.poll(() => fs.existsSync(path.join(lib, moved)), { timeout: 10_000 }).toBe(true);
    expect(fs.existsSync(path.join(backup, moved))).toBe(true);
    // A full read of the folder must recognise the moved file, not list it a second time.
    await button(page, 'Settings').click(); await button(page, 'Save').click();
    await page.getByText('Discogs token').waitFor({ state: 'detached' });
    expect(await page.getByRole('row').count()).toBe(3);

    await row.hover(); await row.getByRole('button', { name: 'Drop' }).click();
    await row.waitFor({ state: 'detached' });
    expect(fs.existsSync(path.join(lib, moved))).toBe(false);
    expect(fs.existsSync(path.join(backup, '_Rejected', moved))).toBe(true);
    expect(await page.getByRole('row').count()).toBe(2);
    if (WINDOWS) {
      const names = execFileSync('powershell', ['-NoProfile', '-Command',
        "(New-Object -ComObject Shell.Application).Namespace(10).Items() | ForEach-Object { $_.Name }"], { encoding: 'utf-8' });
      expect(names).toContain('Nobody - Bin Me');
    }
  });

  it.runIf(WINDOWS)('Windows: the top bar leaves room for the window buttons', async () => {
    run = await start(box); const { page } = run;
    await button(page, 'Skip').click(); await inMain(page);
    const free = await page.evaluate(() => { const r = (navigator as any).windowControlsOverlay.getTitlebarAreaRect(); return r.x + r.width; });
    const help = (await button(page, 'Help').boundingBox())!;
    expect(help.x + help.width).toBeLessThanOrEqual(free);
  });
});
