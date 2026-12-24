/**
 * The DJ Tools pipeline (download, tag, file, backup, restore) as a local server.
 *
 * The Python code in pipeline/ is DJ Tools' own; this starts it on a free port with a
 * token only this app knows, and calls its JSON API. Its settings file and remembered
 * data (learned genres, the downloader's skip list) live in the app's data folder.
 */
import { spawn, ChildProcess, execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import { stopProgram, WINDOWS } from './platform';

export interface PipelineReply { ok: boolean; output?: string;[key: string]: any }

/** With this code the server leaves to be started again with new settings (Windows; see djui.py). */
const RESTART = 75;
const PYTHONS = ['/usr/bin/python3', '/opt/homebrew/bin/python3', '/usr/local/bin/python3'];

/** The app's own Python when it ships one; a system Python only when run from source without it. */
export function findPython(bundled = '', env = process.env): string {
  if (env.BDJ_PYTHON) return env.BDJ_PYTHON;
  if (bundled && fs.existsSync(bundled)) return bundled;
  return PYTHONS.find(p => fs.existsSync(p)) ?? (WINDOWS ? 'python' : 'python3');
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address() as net.AddressInfo; srv.close(() => resolve(port)); });
  });
}

/** Where an installed DJ Tools keeps its settings file, read from its app bundle. '' if there is none. */
export function djToolsSettingsPath(home: string): string {
  if (process.platform !== 'darwin') return '';
  for (const app of ['/Applications/DJ Tools.app', path.join(home, 'Applications', 'DJ Tools.app')]) {
    const plist = path.join(app, 'Contents', 'Info.plist');
    if (!fs.existsSync(plist)) continue;
    const read = (key: string) => {
      try { return execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', plist], { encoding: 'utf-8' }).trim(); } catch { return ''; }
    };
    const settings = read('DJToolsSettings') || (read('DJToolsCode') ? path.join(read('DJToolsCode'), 'settings.ini') : '');
    if (settings && fs.existsSync(settings)) return settings;
  }
  return '';
}

/**
 * First run: start from DJ Tools' settings and what it has learned (genres per artist and
 * label, tracks already downloaded or cleared out). bedroomDJ never writes to openDJ, so the
 * month smart list is switched off in the copy. Returns true if something was imported.
 */
export function importDjTools(fromSettings: string, toDir: string): boolean {
  const target = path.join(toDir, 'settings.ini');
  if (fs.existsSync(target) || !fromSettings || !fs.existsSync(fromSettings)) return false;
  fs.mkdirSync(path.join(toDir, 'data'), { recursive: true });
  let text = fs.readFileSync(fromSettings, 'utf-8');
  text = /^month_lists\s*=.*$/m.test(text) ? text.replace(/^month_lists\s*=.*$/m, 'month_lists = no') : text.replace(/^\[opendj\]\s*$/m, '[opendj]\nmonth_lists = no');
  if (!/^month_lists = no$/m.test(text)) text += '\n[opendj]\nmonth_lists = no\n';
  fs.writeFileSync(target, text, { mode: 0o600 });
  const data = path.join(path.dirname(fromSettings), 'data');
  for (const name of ['learned.json', 'downloaded.txt', 'rejected.tsv']) {
    const src = path.join(data, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(toDir, 'data', name));
  }
  return true;
}

export class Pipeline {
  private proc: ChildProcess | null = null;
  private port = 0;
  private readonly token = crypto.randomBytes(24).toString('hex');
  private stopping = false;

  /**
   * `codeDir` holds the Python files; `dataDir` holds settings.ini and data/.
   * `python` and `toolsDir` (yt-dlp, ffmpeg, deno) are the copies the app ships; where one is
   * missing (run from source without them) the computer's own is used.
   */
  constructor(private codeDir: string, private dataDir: string, private python = '', private toolsDir = '') { }

  /** Settings have been saved (or imported) before. */
  configured(): boolean { return fs.existsSync(path.join(this.dataDir, 'settings.ini')); }

  async start(): Promise<void> {
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.port = await freePort();
    this.launch();
    await this.waitUntilUp();
  }

  private launch(): void {
    const tools = this.toolsDir && fs.existsSync(this.toolsDir) ? this.toolsDir : '';
    const proc = spawn(findPython(this.python), ['-u', path.join(this.codeDir, 'bdj_server.py')], {
      env: {
        ...process.env,
        // The app's own tools come first, for the pipeline and for everything it starts.
        ...(tools ? { BDJ_TOOLS: tools, PATH: `${tools}${path.delimiter}${process.env.PATH ?? ''}` } : {}),
        BDJ_TOKEN: this.token, DJUI_PORT: String(this.port), DJUI_NO_BROWSER: '1',
        DJTOOLS_SETTINGS: path.join(this.dataDir, 'settings.ini'), PYTHONDONTWRITEBYTECODE: '1',
        // Windows cannot replace a running program: a copy the server started itself would outlive the app.
        ...(WINDOWS ? { DJUI_RESTART_EXIT: String(RESTART) } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = proc;
    proc.stdout?.resume();
    proc.stderr?.on('data', d => console.error('[pipeline]', d.toString().trim()));
    proc.on('error', e => console.error('[pipeline] did not start:', e.message));
    proc.on('exit', code => {
      if (this.stopping) return;
      if (WINDOWS && code === RESTART) this.launch();
      else console.error(`[pipeline] stopped (code ${code})`);
    });
  }

  /** Save the settings, then wait until the server runs with them. */
  async saveSettings(body: Record<string, unknown>): Promise<PipelineReply> {
    const before = this.proc;
    const reply = await this.call('settings_save', body);
    if (!reply.ok) return reply;
    if (WINDOWS) for (let i = 0; i < 100 && this.proc === before; i++) await new Promise(r => setTimeout(r, 100));
    else await new Promise(r => setTimeout(r, 800));     // it swaps itself for a new copy in place
    await this.waitUntilUp();
    return reply;
  }

  /** Wait for the server to answer. */
  async waitUntilUp(seconds = 20): Promise<void> {
    for (let i = 0; i < seconds * 5; i++) {
      try { if ((await this.call('status', {}, 2000)).ok) return; } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error('The download and tagging tools did not start.');
  }

  /** POST to the server's API. No time limit unless given: a backup run can take many minutes. */
  call(name: string, body: Record<string, unknown> = {}, timeoutMs = 0): Promise<PipelineReply> {
    const payload = Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port: this.port, path: `/api/${name}`, method: 'POST', timeout: timeoutMs || undefined,
        headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length, 'X-DJ-Token': this.token },
      }, res => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8'))); } catch (e) { reject(e); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', reject);
      req.end(payload);
    });
  }

  stop(): void {
    this.stopping = true;
    // Also stops a running download (djui handles SIGTERM; on Windows the whole tree is stopped).
    stopProgram(this.proc);
  }
}
