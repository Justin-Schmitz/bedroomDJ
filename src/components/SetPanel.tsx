import { useEffect, useState } from 'react';
import { api, AppState, clock, errorText } from '../api';
import { FILE_MANAGER } from '../platform';
import { EnergyArc, Playlist, Track } from '../types';

const ARCS: [EnergyArc, string][] = [['build', 'Build up'], ['wave', 'Wave'], ['peak', 'Peak'], ['cool-down', 'Cool down']];

interface Props {
  state: AppState;
  /** Follows the tag picked in the track list until one is chosen here. */
  listTag: string;
  playingId: string;
  onPlay: (t: Track) => void;
}

/** A tag in, an ordered set out, ready to export for rekordbox or openDJ. */
export function SetPanel({ state, listTag, playingId, onPlay }: Props) {
  const [tag, setTag] = useState('');
  const [all, setAll] = useState(true);
  const [minutes, setMinutes] = useState(60);
  const [arc, setArc] = useState<EnergyArc>('build');
  const [minRating, setMinRating] = useState(0);
  const [set, setSet] = useState<Playlist | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  useEffect(() => { if (listTag) setTag(listTag); }, [listTag]);

  const build = async () => {
    setBusy(true); setError(''); setSaved('');
    try {
      const name = `${tag || 'bedroomDJ set'}${all ? '' : ' beat-matched'}`;
      setSet(await api.buildSet({ name, tag, use_all_tracks: all, duration_minutes: Math.max(10, Math.min(600, minutes || 60)), mood_arc: arc, min_rating: minRating }));
    } catch (e) { setSet(null); setError(errorText(e)); }
    setBusy(false);
  };
  const exportAs = async (format: 'rekordbox_xml' | 'm3u' | 'csv') => {
    if (!set) return;
    setError('');
    try {
      const r = await api.exportSet(set.playlist_id, format);
      if (r.filePath) setSaved(r.filePath);
    } catch (e) { setError(errorText(e)); }
  };

  return (
    <div className="set-panel w-[380px] shrink-0 border-l border-line bg-ink-800 flex flex-col">
      <div className="shrink-0 p-4 space-y-3 border-b border-line">
        <div className="label">Set</div>
        <select className="field w-full font-mono text-[12px]" value={tag} onChange={e => setTag(e.target.value)} aria-label="Tag for the set">
          <option value="">Whole library</option>
          {state.tags.map(t => <option key={t.value} value={t.value}>{t.value} ({t.count})</option>)}
        </select>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-ink-900">
          <button className={`h-7 rounded ${all ? 'bg-ink-600 text-text' : 'text-text-dim hover:text-text'}`} onClick={() => setAll(true)} title="Every track, in tempo groups from slow to fast, by key inside each group">All tracks</button>
          <button className={`h-7 rounded ${!all ? 'bg-ink-600 text-text' : 'text-text-dim hover:text-text'}`} onClick={() => setAll(false)} title="One tempo, picked and ordered for a set of the length you give">Beat-matched</button>
        </div>
        <div className="flex items-center gap-2">
          {!all && <>
            <input className="field w-16 text-right" type="number" min={10} max={600} step={5} value={minutes} onChange={e => setMinutes(Number(e.target.value))} aria-label="Length in minutes" />
            <span className="text-text-dim">min</span>
            <select className="field flex-1 min-w-0" value={arc} onChange={e => setArc(e.target.value as EnergyArc)} aria-label="Energy shape">
              {ARCS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </>}
          <select className={`field ${all ? 'flex-1' : 'w-[92px]'}`} value={minRating} onChange={e => setMinRating(Number(e.target.value))} aria-label="Minimum rating">
            <option value={0}>Any rating</option>
            {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{'★'.repeat(n)}{n < 5 ? '+' : ''}</option>)}
          </select>
        </div>
        <button className="btn-go w-full" disabled={busy} onClick={() => void build()}>{busy ? 'Building…' : 'Build set'}</button>
        {error && <div className="text-bad text-[12px] select-text">{error}</div>}
      </div>
      <div className="flex-1 overflow-y-auto">
        {!set ? (
          <div className="p-4 text-text-faint">Pick a tag and build: the order follows tempo, key and energy.</div>
        ) : (
          <>
            <div className="px-4 py-3 text-[12px] text-text-dim space-y-1 border-b border-line/60 select-text">
              <div className="text-text">{set.track_count} tracks · {clock(set.total_duration_ms)}</div>
              {set.notes?.slice(1).map((n, i) => <div key={i}>{n}</div>)}
            </div>
            {set.tracks.map(pt => (
              <div key={pt.position} onClick={() => onPlay(pt.track)}
                className={`flex items-center gap-2 px-4 h-10 border-b border-line/40 cursor-default hover:bg-ink-700 ${pt.track.track_id === playingId ? 'bg-ink-700' : ''}`}>
                <span className="w-5 text-right text-[11px] font-mono text-text-faint">{pt.position}</span>
                <div className="flex-1 min-w-0">
                  <div className="truncate">{pt.track.title}</div>
                  <div className="truncate text-[11px] text-text-dim">{pt.track.artist}</div>
                </div>
                <span className="font-mono text-[12px] w-8 text-right">{pt.track.bpm ? pt.track.bpm.toFixed(0) : ''}</span>
                <span className="font-mono text-[12px] w-7 text-center text-accent">{pt.track.key_camelot}</span>
              </div>
            ))}
          </>
        )}
      </div>
      {set && (
        <div className="shrink-0 p-4 border-t border-line space-y-2">
          <div className="flex gap-2">
            <button className="btn flex-1" onClick={() => void exportAs('rekordbox_xml')}>Rekordbox XML</button>
            <button className="btn flex-1" onClick={() => void exportAs('m3u')}>M3U</button>
            <button className="btn" onClick={() => void exportAs('csv')}>CSV</button>
          </div>
          {saved && <button className="text-[12px] text-good truncate w-full text-left hover:underline" onClick={() => void api.reveal(saved)} title={saved}>Saved · show in {FILE_MANAGER}</button>}
        </div>
      )}
    </div>
  );
}
