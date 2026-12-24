import { useCallback, useEffect, useRef, useState } from 'react';
import { api, AppState, errorText, Facet, Job } from './api';
import { Track } from './types';
import { usePlayer } from './usePlayer';
import { TopBar } from './components/TopBar';
import { Filter, TrackList } from './components/TrackList';
import { SetPanel } from './components/SetPanel';
import { Player } from './components/Player';
import { BackupSheet } from './components/BackupSheet';
import { SettingsSheet } from './components/SettingsSheet';
import { Welcome } from './components/Welcome';

const WELCOMED = 'bdj.welcomed';

const typing = (el: EventTarget | null) => el instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [genres, setGenres] = useState<Facet[]>([]);
  const [filter, setFilter] = useState<Filter>({ view: 'new', tag: '', genre: '', search: '' });
  const [selectedId, setSelectedId] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [sheet, setSheet] = useState<'' | 'backup' | 'settings' | 'welcome'>('');
  /** A link pasted in the welcome, handed to the top bar. */
  const [link, setLink] = useState({ text: '' });
  const [notice, setNotice] = useState('');
  const player = usePlayer();
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const landed = useRef(false);

  const refresh = useCallback(async () => {
    const f = filterRef.current;
    const q = { search: f.search, tags: f.tag ? [f.tag] : undefined, genres: f.genre ? [f.genre] : undefined, status: f.view === 'new' ? 'new' as const : undefined };
    try {
      const [s, list, facets] = await Promise.all([api.state(), api.tracks(q), api.facets(q)]);
      // An empty inbox on arrival: show the library instead of a blank list.
      if (!landed.current) { landed.current = true; if (s.counts.fresh === 0 && f.view === 'new') { setState(s); setFilter({ ...f, view: 'all' }); return; } }
      setState(s); setTracks(list); setGenres(facets.genres);
    } catch (e) { setNotice(errorText(e)); }
  }, []);

  const [ready, setReady] = useState(false);
  useEffect(() => {
    void api.ready().then(r => { if (r) setReady(true); });
    return api.on('ready', () => setReady(true));
  }, []);
  useEffect(() => { if (ready) void refresh(); }, [ready, filter, refresh]);
  useEffect(() => {
    let timer: number | undefined;
    const offChanged = api.on('changed', () => { if (!ready) return; window.clearTimeout(timer); timer = window.setTimeout(() => void refresh(), 150); });
    const offJob = api.on('job', setJob);
    if (ready) void api.getJob().then(j => { if (j.started) setJob(j); });
    return () => { offChanged(); offJob(); window.clearTimeout(timer); };
  }, [refresh, ready]);
  // The welcome is for a first start only: anyone with saved settings goes straight to their library.
  const known = !!state;
  useEffect(() => { if (state && !state.configured && !localStorage.getItem(WELCOMED)) setSheet('welcome'); }, [known]);  // eslint-disable-line
  useEffect(() => { if (!notice) return; const t = window.setTimeout(() => setNotice(''), 6000); return () => window.clearTimeout(t); }, [notice]);

  const select = useCallback((t: Track) => { setSelectedId(t.track_id); player.play(t, t.status === 'new'); }, [player.play]);

  /** After a decision in the inbox, move on to the next track and play it. */
  const advanceFrom = useCallback((id: string) => {
    const i = tracks.findIndex(t => t.track_id === id);
    const next = tracks[i + 1] ?? tracks[i - 1];
    if (next && filterRef.current.view === 'new') select(next);
    else if (player.track?.track_id === id) { player.stop(); setSelectedId(next?.track_id ?? ''); }
  }, [tracks, select, player.track, player.stop]);

  const keep = useCallback(async (ids: string[]) => {
    if (ids.length === 1 && filterRef.current.view === 'new') advanceFrom(ids[0]);
    await api.keep(ids);
  }, [advanceFrom]);
  const drop = useCallback(async (t: Track) => {
    if (player.track?.track_id === t.track_id || selectedId === t.track_id) advanceFrom(t.track_id);
    try {
      const r = await api.drop(t.track_id);
      if (!r.ok && r.output) setNotice(r.output);
    } catch (e) { setNotice(errorText(e)); }
  }, [advanceFrom, player.track, selectedId]);
  const rate = useCallback((t: Track, stars: number) => { void api.rate(t.track_id, stars); }, []);
  const setGenre = useCallback(async (t: Track, genre: string) => {
    try {
      const r = await api.setGenre(t.track_id, genre);
      if (r.output) setNotice(r.output);
    } catch (e) { setNotice(errorText(e)); }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || sheet || e.metaKey || e.ctrlKey || e.altKey) return;
      const i = tracks.findIndex(t => t.track_id === selectedId);
      const current = i >= 0 ? tracks[i] : null;
      const key = e.key.toLowerCase();
      if (key === ' ') { e.preventDefault(); if (player.track) player.toggle(); else if (tracks[0]) select(tracks[0]); }
      else if (key === 'arrowdown') { e.preventDefault(); const n = tracks[Math.min(tracks.length - 1, i + 1)]; if (n) select(n); }
      else if (key === 'arrowup') { e.preventDefault(); const n = tracks[Math.max(0, i - 1)]; if (n) select(n); }
      else if (key === 'arrowright') { e.preventDefault(); player.seek(player.time + 15); }
      else if (key === 'arrowleft') { e.preventDefault(); player.seek(player.time - 15); }
      else if (!current) return;
      else if (key === 'k') void keep([current.track_id]);
      else if (key === 'd') void drop(current);
      else if (/^[0-5]$/.test(key)) rate(current, Number(key));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tracks, selectedId, sheet, player, select, keep, drop, rate]);

  if (!state) return <div className="h-full flex items-center justify-center text-text-faint drag">{notice || 'Starting…'}</div>;  // the top of the window stays draggable

  return (
    <div className="h-full flex flex-col">
      <TopBar state={state} link={link} job={job} onJob={setJob} onBackup={() => setSheet('backup')} onSettings={() => setSheet('settings')} onHelp={() => setSheet('welcome')} />
      <div className="flex-1 min-h-0 flex">
        <TrackList state={state} tracks={tracks} genres={genres} filter={filter} onFilter={setFilter}
          selectedId={selectedId} playingId={player.track?.track_id ?? ''} onSelect={select}
          onKeep={ids => void keep(ids)} onDrop={t => void drop(t)} onRate={rate} onGenre={(t, g) => void setGenre(t, g)}
          onReveal={t => void api.revealTrack(t.track_id)} />
        <SetPanel state={state} listTag={filter.tag} playingId={player.track?.track_id ?? ''} onPlay={t => { setSelectedId(t.track_id); player.play(t, false); }} />
      </div>
      <Player player={player} />
      {notice && <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-md bg-ink-600 border border-line shadow-xl max-w-[70%] select-text">{notice}</div>}
      {sheet === 'welcome' && <Welcome onClose={pasted => { localStorage.setItem(WELCOMED, '1'); if (pasted) setLink({ text: pasted }); setSheet(''); void refresh(); }} />}
      {sheet === 'backup' && <BackupSheet state={state} onClose={() => setSheet('')} onChanged={() => void refresh()} />}
      {sheet === 'settings' && <SettingsSheet onClose={() => setSheet('')} onSaved={() => void refresh()} onWelcome={() => setSheet('welcome')} />}
    </div>
  );
}
