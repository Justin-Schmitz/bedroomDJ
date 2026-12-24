/** What the welcome tests share. */
import * as fs from 'fs';
import * as path from 'path';
import { Page } from 'playwright-core';
import { Sandbox } from './harness';

export const TITLES = ['Do you have a backup?', 'Find a YouTube or Spotify playlist', 'Keep the tracks you like and tag them', 'Build a set and export it'];
export const at = (page: Page, step: number) => page.getByRole('heading', { name: TITLES[step] }).waitFor();
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const inMain = (page: Page) => page.getByPlaceholder('Paste a YouTube or Spotify link or playlist').waitFor();
export const welcomeGone = async (page: Page) => { await page.getByRole('dialog').waitFor({ state: 'detached' }); await inMain(page); };
export const shot = async (page: Page, name: string) => {
  if (!process.env.BDJ_SHOTS) return;
  fs.mkdirSync(process.env.BDJ_SHOTS, { recursive: true });
  await page.waitForTimeout(400);      // let the button's fade finish
  await page.screenshot({ path: path.join(process.env.BDJ_SHOTS, `${name}.png`) });
};
export const made = (box: Sandbox, name: string) => { const p = path.join(box.root, name); fs.mkdirSync(p, { recursive: true }); return p; };
