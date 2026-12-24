/**
 * Starts the built app from source in a sandbox: its own profile, home folder and Trash, so
 * nothing of this computer's real library or settings is read or written. The analysis engine
 * is left out (it is large, and listens on a port AI DJ shares).
 */
import { _electron, ElectronApplication, Page } from 'playwright-core';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(__dirname, '../..');

export interface Sandbox { root: string; home: string; profile: string; settings: string }

export function sandbox(): Sandbox {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bdj-e2e-')));
  const home = path.join(root, 'home'), profile = path.join(root, 'profile');
  fs.mkdirSync(home); fs.mkdirSync(profile);
  return { root, home, profile, settings: path.join(profile, 'pipeline', 'settings.ini') };
}

/** Windows lets go of a closed app's files a moment later. */
export const cleanUp = (box: Sandbox) => fs.rmSync(box.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

export interface Running { app: ElectronApplication; page: Page; pick: (folder: string) => Promise<void>; close: () => Promise<void> }

export async function start(box: Sandbox): Promise<Running> {
  const app = await _electron.launch({
    executablePath: require('electron') as unknown as string,
    // The mock keychain: a changed home folder must never bring up a Keychain question.
    args: [ROOT, '--use-mock-keychain'],
    cwd: ROOT,
    env: {
      ...process.env as Record<string, string>,
      HOME: box.home, CFFIXED_USER_HOME: box.home, USERPROFILE: box.home,
      BDJ_USER_DATA: box.profile, BDJ_TRASH: path.join(box.root, 'trash'),
      BDJ_SIDECAR: path.join(box.root, 'no-engine'),
      BDJ_DEV_URL: pathToFileURL(path.join(ROOT, 'dist', 'index.html')).href,
    },
  });
  app.process().stderr?.on('data', d => { if (/\[bedroomDJ\]|\[pipeline\]/.test(String(d))) console.error(String(d).trim()); });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  return {
    app, page,
    /** What the next folder dialogs answer; '' = cancelled. */
    pick: folder => app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = (async () => ({ canceled: !f, filePaths: f ? [f] : [] })) as typeof dialog.showOpenDialog;
    }, folder),
    close: () => app.close(),
  };
}

/** settings.ini as { section: { key: value } }. */
export function readSettings(file: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  let section = '';
  for (const line of fs.readFileSync(file, 'utf-8').split(/\r?\n/)) {
    const head = /^\[(.+)\]$/.exec(line), pair = /^([^#=]+?)\s*=\s*(.*)$/.exec(line);
    if (head) out[section = head[1]] = {};
    else if (pair) out[section][pair[1]] = pair[2].trim();
  }
  return out;
}
