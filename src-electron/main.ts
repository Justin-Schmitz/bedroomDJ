import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Database from 'better-sqlite3';
import { DatabaseManager } from './database/index';
import { LibraryManager } from './database/library';
import { AnalysisManager } from './database/analysis';
import { TrackRepository } from './database/tracks';
import { HotCueRepository } from './database/hotcues';
import { StructureAnalyzer } from './database/structureAnalysis';
import { LibraryQuery } from './database/libraryQuery';
import { SetSequencer } from './playlist/sequencer';
import { exportM3U, exportRekordboxXml, exportCsv, ExportCue } from './playlist/exporter';
import { backfillMixability } from './audio/mixability';
import { generateHotCues } from './audio/cues';
import { Pipeline, djToolsSettingsPath, importDjTools } from './pipeline';
import { onNetwork } from './folders';
import { program, pythonIn, stopProgram, WINDOWS } from './platform';
import { cleanTag } from './tag';
import { SetParams } from '../src/types';

/** Parallel /analyze requests: the engine is heavy; more just queues and times out. */
const ANALYSIS_CONCURRENCY = 2;

let db: DatabaseManager;
let library: LibraryManager;
let analysis: AnalysisManager;
let tracks: TrackRepository;
let hotCues: HotCueRepository;
let structure: StructureAnalyzer;
let sequencer: SetSequencer;
let pipeline: Pipeline;
let sidecar: ChildProcess | null = null;
let win: BrowserWindow | null = null;

app.setName('bedroomDJ');
if (WINDOWS) app.setAppUserModelId('app.bedroomdj');
// For automated end-to-end tests only: keep the app's data in a folder of the test's own.
const sandbox = !!process.env.BDJ_USER_DATA && path.isAbsolute(process.env.BDJ_USER_DATA);
if (sandbox) app.setPath('userData', process.env.BDJ_USER_DATA!);

/** What the status line shows. */
const activity = { engine: 'starting' as 'starting' | 'ready' | 'error', engineError: '', analysing: false, startup: '' };

const send = (channel: string, payload?: unknown) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };
const changed = () => send('changed');
const expand = (p: string) => (p === '~' || /^~[\\/]/.test(p) ? path.join(os.homedir(), p.slice(1)) : p);

// ── First run: bring over what the two older apps already know ───────────────

/** The AI DJ library with the most analysed tracks, if that app was used on this computer. */
function aiDjLibrary(): string | null {
  const base = app.getPath('appData');
  let best: string | null = null, most = 0;
  for (const name of ['AI DJ', 'ai-dj']) {
    const file = path.join(base, name, 'library.sqlite');
    if (!fs.existsSync(file)) continue;
    try {
      const src = new Database(file, { readonly: true });
      const n = (src.prepare('SELECT COUNT(*) AS n FROM track_structure').get() as { n: number }).n;
      src.close();
      if (n > most) { most = n; best = file; }
    } catch { /* not a library this app can read */ }
  }
  return best;
}

async function firstRunImports(dbPath: string, pipelineData: string): Promise<void> {
  if (sandbox) return;      // a test profile starts empty: never with this computer's real library and folders
  if (!fs.existsSync(dbPath)) {
    const from = aiDjLibrary();
    if (from) {
      const src = new Database(from, { readonly: true });
      await src.backup(dbPath);          // a consistent copy, even if AI DJ is open
      src.close();
      const copy = new Database(dbPath);
      copy.exec('DELETE FROM playlist_tracks; DELETE FROM playlists;');
      copy.close();
      activity.startup = 'Brought in the analysis from AI DJ.';
    }
  }
  if (importDjTools(djToolsSettingsPath(os.homedir()), pipelineData)) activity.startup += ' Brought in the DJ Tools settings.';
}

// ── Analysis engine ─────────────────────────────────────────────────────────

/** A folder of what the app ships with: in the app's Resources, or vendor/ when run from source. */
const shipped = (...parts: string[]) => (app.isPackaged
  ? path.join(process.resourcesPath, ...parts)
  : path.join(app.getAppPath(), 'vendor', ...parts));

function sidecarBinary(): string {
  return process.env.BDJ_SIDECAR || shipped('mlsidecar', program('mlsidecar'));
}

let analysisRun: Promise<void> | null = null;
/** Analyse everything that is waiting: tempo/key/energy first, then beat grid and cues. One run at a time. */
function kickAnalysis(): void {
  if (analysisRun || activity.engine !== 'ready') return;
  activity.analysing = true;
  changed();
  analysisRun = (async () => {
    try {
      for (; ;) {
        await analysis.runQueue(ANALYSIS_CONCURRENCY, changed);
        await structure.runQueue();
        // Tracks that arrived while the queue ran.
        const more = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tracks WHERE is_analyzed = 0');
        if (!more?.n) break;
      }
    } catch (e) { console.error('[bedroomDJ] analysis queue:', e); }
    analysisRun = null;
    activity.analysing = false;
    changed();
  })();
}

async function startEngine(apiKey: string): Promise<void> {
  const bin = sidecarBinary();
  if (!fs.existsSync(bin)) {
    activity.engine = 'error';
    activity.engineError = 'Tempo and key are missing from this build.';
    return;
  }
  sidecar = spawn(bin, [], { env: { ...process.env, AIDJ_ML_KEY: apiKey }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  sidecar.stdout?.on('data', d => console.log('[engine]', d.toString().trim()));
  sidecar.stderr?.on('data', d => console.error('[engine]', d.toString().trim()));
  sidecar.on('error', err => console.error('[bedroomDJ] engine failed to start:', err));
  try {
    // Windows checks every file of a newly installed program the first time it runs.
    await analysis.waitForSidecar(WINDOWS ? 240 : 90);
    activity.engine = 'ready';
    // A track whose analysis failed last time gets another try on each start.
    await db.run('UPDATE tracks SET is_analyzed = 0 WHERE is_analyzed = -1');
    kickAnalysis();
  } catch (e) {
    activity.engine = 'error';
    activity.engineError = (e as Error).message;
  }
  changed();
}

// ── Library ─────────────────────────────────────────────────────────────────

async function libraryFolder(): Promise<string> {
  return expand(String((await pipeline.call('status')).library ?? '~/Music/DJ'));
}

let scanRun: Promise<unknown> = Promise.resolve();
/** Bring the track list in step with the library folder, then analyse what is new. Scans never overlap. */
function rescan(statusForNew: 'new' | 'kept'): Promise<void> {
  const run = scanRun.then(async () => {
    const result = await library.scan(await libraryFolder(), statusForNew);
    for (const line of result.errors) console.warn('[scan]', line);
    changed();
    kickAnalysis();
  });
  scanRun = run.catch(e => console.error('[bedroomDJ] scan:', e));
  return run;
}

async function initBackend(): Promise<void> {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  const dbPath = path.join(userData, 'library.sqlite');
  const pipelineData = path.join(userData, 'pipeline');
  const firstRun = !fs.existsSync(dbPath);
  await firstRunImports(dbPath, pipelineData);

  db = new DatabaseManager(dbPath);
  await db.init();
  tracks = new TrackRepository(db);
  library = new LibraryManager(db);
  hotCues = new HotCueRepository(db);
  sequencer = new SetSequencer(db);
  const apiKey = crypto.randomBytes(32).toString('hex');
  analysis = new AnalysisManager(db, apiKey);
  structure = new StructureAnalyzer(db, hotCues, apiKey);
  structure.onProgress = p => { if (p.status !== 'running') changed(); };

  const codeDir = app.isPackaged ? path.join(process.resourcesPath, 'pipeline') : path.join(app.getAppPath(), 'pipeline');
  pipeline = new Pipeline(codeDir, pipelineData, pythonIn(shipped('python')), shipped('tools'));
  const ffmpeg = shipped('tools', program('ffmpeg'));
  if (!process.env.BDJ_FFMPEG && fs.existsSync(ffmpeg)) process.env.BDJ_FFMPEG = ffmpeg;
  await pipeline.start();

  await hotCues.syncGridTempos();
  // What is already in the library on the first run is the DJ's own collection: kept, not "new".
  await rescan(firstRun ? 'kept' : 'new');
  void startEngine(apiKey);
  // Tracks analysed before mixability was measured: measure now, and place their cues again.
  void backfillMixability(db as any, async (trackId, m) => {
    const s = await hotCues.getStructure(trackId);
    if (s && s.sections?.length) await hotCues.saveAiCues(trackId, generateHotCues(s as any, { bassInMs: m.bassInMs }));
  }).catch(e => console.warn('[bedroomDJ] mixability backfill:', e));
}

// ── Getting new music ───────────────────────────────────────────────────────

let jobTimer: NodeJS.Timeout | null = null;
function watchJob(): void {
  if (jobTimer) return;
  jobTimer = setInterval(async () => {
    try {
      const job = await pipeline.call('job');
      send('job', job);
      if (job.done) {
        clearInterval(jobTimer!); jobTimer = null;
        await pipeline.call('flush').catch(() => null);
        await rescan('new');
      }
    } catch { /* the server is restarting */ }
  }, 700);
}

function registerIpc(): void {
  const handle = (channel: string, fn: (...args: any[]) => unknown) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

  handle('state', async () => {
    const status = await pipeline.call('status');
    const counts = await db.get<{ total: number; fresh: number; waiting: number; failed: number }>(`
      SELECT COUNT(*) AS total, COALESCE(SUM(status = 'new'), 0) AS fresh,
             COALESCE(SUM(is_analyzed = 0 OR (is_analyzed = 1 AND NOT EXISTS (SELECT 1 FROM track_structure s WHERE s.track_id = tracks.track_id))), 0) AS waiting,
             COALESCE(SUM(is_analyzed = -1), 0) AS failed FROM tracks`);
    return {
      library: status.library, configured: pipeline.configured(), month: status.month, genres: status.genres ?? [],
      backup: { set: !!status.backup_set, connected: !!status.nas, canConnect: !!status.backup_set && !!status.can_connect, folder: status.archive ?? '' },
      // bedroomDJ never uses openDJ, so that check of the pipeline's does not apply here.
      problems: ((status.problems ?? []) as string[]).filter(p => !/openDJ/.test(p)),
      tags: await tracks.getFileTags(),
      counts, activity,
    };
  });

  handle('get:start', async ({ url, tag }: { url: string; tag: string }) => {
    const month = cleanTag(tag);
    const reply = await pipeline.call('download', { url: String(url ?? '').trim(), month });
    if (reply.ok) watchJob();
    return reply;
  });
  handle('get:stop', () => pipeline.call('job', { stop: true }));
  handle('get:job', () => pipeline.call('job'));

  handle('library:query', (q: LibraryQuery) => tracks.queryTracks(q ?? {}));
  handle('library:facets', (q: LibraryQuery) => tracks.getFacets(q ?? {}));

  handle('track:audio', async (trackId: string) => {
    const t = await tracks.getTrack(String(trackId));
    if (!t) throw new Error('Track not found');
    return fs.promises.readFile(t.file_path);
  });
  handle('track:cues', async (trackId: string) => {
    const cues = await hotCues.getCues(String(trackId));
    const named: [number, string][] = [[0, 'Intro'], [1, 'Drop'], [7, 'Outro']];
    return named.filter(([slot]) => cues[slot]).map(([slot, label]) => ({ label, position_ms: cues[slot]!.position_ms }));
  });
  handle('track:reveal', async (trackId: string) => {
    const t = await tracks.getTrack(String(trackId));
    if (t) shell.showItemInFolder(t.file_path);
  });
  handle('track:keep', async (trackIds: string[]) => {
    for (const id of trackIds) await db.run(`UPDATE tracks SET status = 'kept' WHERE track_id = ?`, [String(id)]);
    changed();
  });
  handle('track:rate', async ({ trackId, rating }: { trackId: string; rating: number }) => {
    const stars = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    // Rating a track is a decision about it: it is no longer "new".
    await db.run(`UPDATE tracks SET rating = ?, status = CASE WHEN ? > 0 THEN 'kept' ELSE status END WHERE track_id = ?`, [stars, stars, String(trackId)]);
    changed();
  });
  handle('track:drop', async (trackId: string) => {
    const t = await tracks.getTrack(String(trackId));
    if (!t) return { ok: true };
    let reply: { ok: boolean; output?: string } = { ok: true };
    if (fs.existsSync(t.file_path)) {
      const what = { path: t.file_path, stars: t.rating, artist: t.artist, title: t.title };
      if (WINDOWS && !process.env.BDJ_TRASH) {
        // The Recycle Bin is not a folder files can be moved into: Windows has to do it. A drive
        // without one (some USB and network drives) refuses, and the file then stays where it is.
        reply = await pipeline.call('drop_start', what);
        if (!reply.ok) return reply;
        const { rel, files } = reply as unknown as { rel: string; files: string[] };
        try { await shell.trashItem(files[0]); } catch (e) {
          console.error('[bedroomDJ] Recycle Bin:', e);
          return { ok: false, output: 'Windows could not move this track to the Recycle Bin, so it is still there. If it is playing in another program, close that and try again.' };
        }
        for (const extra of files.slice(1)) await shell.trashItem(extra).catch(() => null);
        reply = await pipeline.call('drop_finish', { rel });
      } else reply = await pipeline.call('drop', what);
      if (fs.existsSync(t.file_path)) return { ok: false, output: reply.output || 'The file could not be moved to the Trash.' };
    }
    await tracks.deleteTrack(t.track_id);
    changed();
    return reply;
  });
  handle('track:genre', async ({ trackId, genre }: { trackId: string; genre: string }) => {
    const t = await tracks.getTrack(String(trackId));
    if (!t) return { ok: false, output: 'Track not found' };
    const reply = await pipeline.call('regenre', { path: t.file_path, genre: String(genre) });
    if (reply.ok) {
      // The file's contents changed with the tag: forget the old checksum.
      await db.run('UPDATE tracks SET file_path = ?, file_sha256 = NULL WHERE track_id = ?', [reply.path, t.track_id]);
      await tracks.setGenre(t.track_id, reply.genre);
      changed();
    }
    return reply;
  });

  handle('set:build', (params: SetParams) => sequencer.generate({ ...params, tag: params.tag || undefined }));
  handle('set:export', async ({ playlistId, format }: { playlistId: string; format: 'rekordbox_xml' | 'm3u' | 'csv' }) => {
    const EXT = { rekordbox_xml: 'xml', m3u: 'm3u', csv: 'csv' } as const;
    if (!(format in EXT)) throw new Error(`Unknown export format: ${format}`);
    const playlist = await sequencer.load(String(playlistId));
    if (!playlist) throw new Error('Build the set again: it is no longer stored.');
    const exportTracks = await Promise.all(playlist.tracks.map(async pt => {
      const id = pt.track.track_id;
      const cues = (await hotCues.getCues(id)).filter(Boolean) as ExportCue[];
      const grid = await hotCues.getStructure(id);
      return {
        position: pt.position, file_path: pt.track.file_path, title: pt.track.title, artist: pt.track.artist,
        album: pt.track.album, genre: pt.track.genre_primary, duration_ms: pt.track.duration_ms,
        sample_rate: pt.track.sample_rate, bitrate: pt.track.bitrate,
        bpm: grid?.bpm || pt.track.bpm, key_camelot: pt.track.key_camelot,
        cues: cues.map(c => ({ slot: c.slot, position_ms: c.position_ms, label: c.label, color: c.color })),
        first_downbeat_ms: grid?.downbeats_ms?.find(d => d >= 0),
      };
    }));
    const data = { name: playlist.name, playlist_id: playlist.playlist_id, tracks: exportTracks };
    const fileName = `${playlist.name.replace(/[^\w\s-]/g, '_')}.${EXT[format]}`;
    // For automated end-to-end tests only: export straight to a folder, with no dialog.
    const auto = process.env.BDJ_AUTOMATION_EXPORT_DIR;
    let filePath: string | undefined;
    if (auto && path.isAbsolute(auto)) { fs.mkdirSync(auto, { recursive: true }); filePath = path.join(auto, fileName); }
    else {
      const picked = await dialog.showSaveDialog(win!, { title: 'Export set', defaultPath: fileName, filters: [{ name: EXT[format].toUpperCase(), extensions: [EXT[format]] }] });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      filePath = picked.filePath;
    }
    const content = format === 'm3u' ? exportM3U(data) : format === 'rekordbox_xml' ? exportRekordboxXml(data) : exportCsv(data);
    fs.writeFileSync(filePath, content, 'utf-8');
    return { filePath, tracks: exportTracks.length };
  });
  handle('reveal', (filePath: string) => shell.showItemInFolder(String(filePath)));

  /** Without a backup folder the app uses the library and downloads folders only. */
  const backupSet = async () => !!(await pipeline.call('status')).backup_set;
  const NO_BACKUP = { ok: false, output: 'No backup folder is set.' };

  handle('backup:connect', async () => {
    if (!await backupSet()) return NO_BACKUP;
    const reply = await pipeline.call('connect');
    if (reply.ok) await pipeline.call('flush').catch(() => null);
    return reply;
  });
  handle('backup:run', async () => {
    if (!await backupSet()) return NO_BACKUP;
    await pipeline.call('flush').catch(() => null);
    return pipeline.call('archive');
  });
  handle('backup:find', async (words: string) => (await backupSet() ? pipeline.call('pick', { words: String(words ?? '') }) : NO_BACKUP));
  handle('backup:restore', async (words: string) => {
    if (!await backupSet()) return NO_BACKUP;
    const reply = await pipeline.call('pick', { words: String(words ?? ''), copy: true });
    // Tracks brought back from the backup are ones the DJ asked for: kept, not "new".
    await rescan('kept');
    return reply;
  });

  handle('settings:get', () => pipeline.call('settings_get'));
  handle('settings:save', async (body: Record<string, unknown>) => {
    // bedroomDJ never writes to openDJ: no smart lists, whatever the form sends.
    const reply = await pipeline.saveSettings({ ...body, month_lists: false });
    if (reply.ok) await rescan('kept');
    return reply;
  });
  handle('folder:on-network', (folder: string) => onNetwork(String(folder)));
  handle('settings:choose-folder', async () => {
    const picked = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] });
    return picked.canceled ? '' : picked.filePaths[0];
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1080, minHeight: 640,
    backgroundColor: '#0e0e12',
    // The top bar is the title bar; on Windows its buttons are drawn over the right-hand end.
    ...(WINDOWS
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#15151b', symbolColor: '#9a9aa8', height: 51 } }
      : { titleBarStyle: 'hiddenInset' as const }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: false },
  });
  if (WINDOWS) win.removeMenu();
  if (app.isPackaged) void win.loadFile(path.join(__dirname, '../../dist/index.html'));
  else void win.loadURL(process.env.BDJ_DEV_URL || 'http://localhost:1421');
  if (process.env.BDJ_DEVTOOLS === '1') win.webContents.openDevTools();
  win.on('closed', () => { win = null; });
}

function shutDown(): void {
  if (jobTimer) { clearInterval(jobTimer); jobTimer = null; }
  stopProgram(sidecar);
  pipeline?.stop();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    // The window first: starting the tools and reading the library can take a while on a first launch.
    let ready = false;
    ipcMain.handle('ready', () => ready);
    createWindow();
    try {
      await initBackend();
    } catch (e) {
      console.error('[bedroomDJ] could not start:', e);
      dialog.showErrorBox('bedroomDJ could not start', (e as Error).message);
      shutDown();
      app.quit();
      return;
    }
    registerIpc();
    ready = true;
    send('ready');
  });
  // One window, and helpers that must not outlive it: closing the window quits the app.
  app.on('window-all-closed', () => { shutDown(); app.quit(); });
  app.on('quit', shutDown);
}
