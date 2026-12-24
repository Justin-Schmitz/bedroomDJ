import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { cleanUp, readSettings, Running, Sandbox, sandbox, start } from './harness';
import { at, button, inMain, made, welcomeGone } from './welcome';

const LINK = 'https://www.youtube.com/playlist?list=PLtest';
let box: Sandbox, run: Running | null = null;
beforeEach(() => { box = sandbox(); });
afterEach(async () => { await run?.close(); run = null; cleanUp(box); });

describe('welcome on a first start: refusals, Skip, keyboard', () => {
  it('a backup inside the music folder is refused in plain words and nothing is saved', async () => {
    const music = made(box, 'Music'), inside = made(box, path.join('Music', 'Backup'));
    run = await start(box); const { page } = run;
    await at(page, 0);
    await run.pick(inside); await button(page, 'Browse').click(); await page.getByText(inside).waitFor();
    await run.pick(music); await button(page, 'Change').last().click(); await page.getByText('Your music folder:').waitFor();
    await button(page, 'Next').click();
    expect(await page.getByRole('alert').innerText()).toMatch(/different place from your music folder/);
    await at(page, 0);
    expect(fs.existsSync(box.settings)).toBe(false);
  });

  it('Skip leaves a working app with the usual folders, and the welcome does not come back', async () => {
    run = await start(box);
    await at(run.page, 0);
    await button(run.page, 'Skip').click(); await welcomeGone(run.page);
    expect(readSettings(box.settings).folders.backup).toBe('');
    expect(fs.existsSync(path.join(box.home, 'Music', 'DJ'))).toBe(true);
    expect(await run.page.getByText(/not set up|does not exist/).count()).toBe(0);
    await run.close(); run = await start(box);
    await inMain(run.page); await run.page.waitForTimeout(500);
    expect(await run.page.getByRole('dialog').count()).toBe(0);
  });

  it('keyboard only: Enter goes on, even after a click on another button; a pasted link is ready at the top', async () => {
    run = await start(box); const { page } = run;
    await at(page, 0);
    await run.pick(''); await button(page, 'Browse').click();
    await page.keyboard.press('Enter'); await at(page, 1);
    await page.keyboard.type(LINK);
    expect(await page.getByLabel('Playlist link').inputValue()).toBe(LINK);
    await page.keyboard.press('Enter'); await at(page, 2);
    await page.keyboard.press('Enter'); await at(page, 3);
    // What the field holds at the very moment the welcome is gone, not a little later.
    await page.evaluate(() => {
      new MutationObserver((_, self) => {
        if (document.querySelector('[role=dialog]')) return;
        self.disconnect();
        document.body.dataset.first = document.querySelector<HTMLInputElement>('input[placeholder^="Paste a YouTube"]')!.value;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.keyboard.press('Enter'); await welcomeGone(page);
    expect(await page.evaluate(() => document.body.dataset.first)).toBe(LINK);

    // The same link once more, after the field was emptied.
    const field = page.getByPlaceholder('Paste a YouTube or Spotify link or playlist');
    await field.fill('');
    await button(page, 'Help').click(); await at(page, 0);
    await button(page, 'Next').click(); await at(page, 1);
    await page.getByLabel('Playlist link').fill(LINK);
    await button(page, 'Skip').click(); await welcomeGone(page);
    expect(await field.inputValue()).toBe(LINK);
  });
});
