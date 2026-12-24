import { CuePoint, Playlist, SetParams, Track } from './types';

declare global {
  interface Window {
    bdj: {
      platform: string;
      invoke: (channel: string, ...args: unknown[]) => Promise<any>;
      on: (channel: string, listener: (payload: any) => void) => () => void;
    };
  }
}

export interface Facet { value: string; count: number }

export interface AppState {
  library: string;
  /** Folders have been saved before: not a first start. */
  configured: boolean;
  /** This month's tag, e.g. "december_2026": the default for new downloads. */
  month: string;
  genres: string[];
  backup: { set: boolean; connected: boolean; canConnect: boolean; folder: string };
  problems: string[];
  tags: Facet[];
  counts: { total: number; fresh: number; waiting: number; failed: number };
  activity: { engine: 'starting' | 'ready' | 'error'; engineError: string; analysing: boolean; startup: string };
}

export interface Job {
  ok: boolean; done: boolean; started: boolean; output: string;
  item: number; total: number; pct: number; title: string; saved: number;
  phase: string; summary: string; filed_ok: boolean;
}

export interface Reply { ok: boolean; output?: string;[key: string]: any }

export interface TrackQuery { search?: string; genres?: string[]; tags?: string[]; status?: 'new' }

const call = (channel: string, ...args: unknown[]) => window.bdj.invoke(channel, ...args);

export const api = {
  on: (channel: string, listener: (payload: any) => void) => window.bdj.on(channel, listener),
  /** False while the app is still starting its tools and reading the library. */
  ready: (): Promise<boolean> => call('ready'),
  state: (): Promise<AppState> => call('state'),
  getStart: (url: string, tag: string): Promise<Reply> => call('get:start', { url, tag }),
  getStop: (): Promise<Reply> => call('get:stop'),
  getJob: (): Promise<Job> => call('get:job'),
  tracks: (q: TrackQuery): Promise<Track[]> => call('library:query', q),
  facets: (q: TrackQuery): Promise<{ genres: Facet[] }> => call('library:facets', q),
  audio: (trackId: string): Promise<Uint8Array<ArrayBuffer>> => call('track:audio', trackId),
  cues: (trackId: string): Promise<CuePoint[]> => call('track:cues', trackId),
  revealTrack: (trackId: string): Promise<void> => call('track:reveal', trackId),
  keep: (trackIds: string[]): Promise<void> => call('track:keep', trackIds),
  rate: (trackId: string, rating: number): Promise<void> => call('track:rate', { trackId, rating }),
  drop: (trackId: string): Promise<Reply> => call('track:drop', trackId),
  setGenre: (trackId: string, genre: string): Promise<Reply> => call('track:genre', { trackId, genre }),
  buildSet: (params: SetParams): Promise<Playlist> => call('set:build', params),
  exportSet: (playlistId: string, format: 'rekordbox_xml' | 'm3u' | 'csv'): Promise<{ canceled?: boolean; filePath?: string; tracks?: number }> => call('set:export', { playlistId, format }),
  reveal: (filePath: string): Promise<void> => call('reveal', filePath),
  backupConnect: (): Promise<Reply> => call('backup:connect'),
  backupRun: (): Promise<Reply> => call('backup:run'),
  backupFind: (words: string): Promise<Reply> => call('backup:find', words),
  backupRestore: (words: string): Promise<Reply> => call('backup:restore', words),
  settingsGet: (): Promise<Reply> => call('settings:get'),
  settingsSave: (body: Record<string, unknown>): Promise<Reply> => call('settings:save', body),
  chooseFolder: (): Promise<string> => call('settings:choose-folder'),
  onNetwork: (folder: string): Promise<boolean> => call('folder:on-network', folder),
};

/** Electron wraps a thrown error's message; this gives back the sentence meant for the user. */
export const errorText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
