import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { cleanUp, readSettings, Running, Sandbox, sandbox, start } from './harness';
import { at, button, made, shot, welcomeGone } from './welcome';

let box: Sandbox, run: Running | null = null;
beforeEach(() => { box = sandbox(); });
afterEach(async () => { await run?.close(); run = null; cleanUp(box); });

describe('welcome on a first start', () => {
  it('no backup: Next to the end, with the usual folders saved and everything else at its default', async () => {
    run = await start(box); const { page } = run;
    await at(page, 0); await shot(page, 'step-1');
    // Nothing technical, and no path the user did not pick.
    const words = async () => (await page.getByRole('dialog').innerText()) + (await page.getByRole('dialog').innerHTML()).replace(/class="[^"]*"/g, '');
    const seen: string[] = [await words()];
    await button(page, 'Next').click();
    await at(page, 1); await shot(page, 'step-2'); seen.push(await words());
    await button(page, 'Back').click(); await at(page, 0);
    await button(page, 'Next').click(); await at(page, 1);
    await button(page, 'Next').click(); await at(page, 2); await shot(page, 'step-3'); seen.push(await words());
    await button(page, 'Next').click(); await at(page, 3); await shot(page, 'step-4'); seen.push(await words());
    for (const text of seen) {
      expect(text).not.toMatch(/\b(port|token|API|database|config\w*|engine|Discogs|smb)\b/i);
      expect(text).not.toMatch(/~[\\/]|[A-Z]:\\|\/Users\/|\/home\//);
    }
    await button(page, 'Start').click(); await welcomeGone(page); await shot(page, 'after-start');
    const s = readSettings(box.settings);
    expect(s.folders.library).toMatch(/^~[\\/]Music[\\/]DJ$/);
    expect(s.folders.downloads).toMatch(/^~[\\/]Downloads[\\/]DJ downloads$/);
    expect(s.folders.backup).toBe('');
    expect([s.folders.unsorted, s.folders.rejected, s.app.port, s.app.clear_out_stars, s.app.keep_free_gb, s.keys.discogs_token, s.backup.connect])
      .toEqual(['Unsorted', '_Rejected', '8765', '3', '10', '', '']);
    expect(Object.keys(s.genres)).toHaveLength(24);
    expect(fs.existsSync(path.join(box.home, 'Music', 'DJ'))).toBe(true);
  });

  it('with a backup and another music folder: both are saved as picked', async () => {
    const backup = made(box, 'My Backup'), music = made(box, 'My Music');
    run = await start(box); const { page } = run;
    await at(page, 0);
    await run.pick(''); await button(page, 'Browse').click();                 // cancelled: nothing changes
    await page.getByText('Just press Next').waitFor();
    await run.pick(backup); await button(page, 'Browse').click();
    await page.getByText(backup).waitFor(); await shot(page, 'step-1-backup-picked');
    await run.pick(music); await button(page, 'Change').last().click();
    await page.getByText(music).waitFor();
    await button(page, 'Next').click(); await at(page, 1);
    const s = readSettings(box.settings);
    expect([s.folders.library, s.folders.backup]).toEqual([music, backup]);
    await page.keyboard.press('Escape'); await welcomeGone(page);
    await button(page, 'Backup').waitFor();
  });
});
