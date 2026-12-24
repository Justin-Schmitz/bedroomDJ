import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { cleanUp, readSettings, Running, Sandbox, sandbox, start } from './harness';
import { at, button, inMain, made, welcomeGone } from './welcome';

let box: Sandbox, run: Running | null = null;
beforeEach(() => { box = sandbox(); });
afterEach(async () => { await run?.close(); run = null; cleanUp(box); });

describe('a profile with saved settings', () => {
  const write = (library: string, backup: string) => {
    fs.mkdirSync(path.dirname(box.settings), { recursive: true });
    fs.writeFileSync(box.settings, ['[folders]', `library = ${library}`, `downloads = ${path.join(box.root, 'down')}`, `backup = ${backup}`,
      'unsorted = Later', 'rejected = _Out', '', '[backup]', 'connect = smb://dj@backup.example/music', '',
      '[opendj]', 'app =', `profile = ${path.join(box.root, 'opendj')}`, 'month_lists = no', '',
      '[keys]', 'discogs_token = not-a-real-token', '', '[app]', 'port = 9111', 'clear_out_stars = 2', 'keep_free_gb = 5', 'file_after_download = no', '',
      '[genres]', 'House = Dance/HOUSE', 'Techno = Dance/TECHNO', '', '[aliases]', 'deep = House', '', '[labels]', 'some label = Techno', ''].join('\n'));
    return fs.readFileSync(box.settings, 'utf-8');
  };

  it('is not shown the welcome, and walking through it from Help or Settings changes nothing', async () => {
    const before = write(made(box, 'lib'), made(box, 'back'));
    run = await start(box); const { page } = run;
    await inMain(page); await page.waitForTimeout(500);
    expect(await page.getByRole('dialog').count()).toBe(0);
    await button(page, 'Help').click(); await at(page, 0);
    await page.getByText(path.join(box.root, 'back')).waitFor();
    for (const step of [1, 2, 3]) { await button(page, 'Next').click(); await at(page, step); }
    await button(page, 'Start').click(); await welcomeGone(page);
    await button(page, 'Settings').click(); await button(page, 'Show the welcome again').click(); await at(page, 0);
    await page.keyboard.press('Escape'); await welcomeGone(page);
    expect(fs.readFileSync(box.settings, 'utf-8')).toBe(before);
  });

  it('changing the backup in the welcome changes that one line only', async () => {
    write(made(box, 'lib'), made(box, 'back')); const other = made(box, 'other');
    const before = readSettings(box.settings);
    run = await start(box); const { page } = run;
    await inMain(page); await button(page, 'Help').click(); await at(page, 0);
    await run.pick(other); await button(page, 'Change').first().click(); await page.getByText(other).waitFor();
    await button(page, 'Next').click(); await at(page, 1);
    expect(readSettings(box.settings)).toEqual({ ...before, folders: { ...before.folders, backup: other } });
  });
});
