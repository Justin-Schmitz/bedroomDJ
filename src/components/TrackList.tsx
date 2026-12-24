import { useEffect, useRef } from 'react';
import { AppState, Facet } from '../api';
import { TRASH } from '../platform';
import { Track } from '../types';

export interface Filter { view: 'new' | 'all'; tag: string; genre: string; search: string }

interface Props {
  state: AppState;
  tracks: Track[];
  genres: Facet[];
  filter: Filter;
  onFilter: (f: Filter) => void;
  selectedId: string;
  playingId: string;
  onSelect: (t: Track) => void;
  onKeep: (ids: string[]) => void;
  onDrop: (t: Track) => void;
  onRate: (t: Track, stars: number) => void;
  onGenre: (t: Track, genre: string) => void;
  onReveal: (t: Track) => void;
}

function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <span className="inline-flex" onClick={e => e.stopPropagation()}>
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} className={`px-px text-[13px] leading-none ${n <= value ? 'text-star' : 'text-ink-500 hover:text-text-dim'}`}
          onClick={() => onChange(n === value ? 0 : n)} aria-label={`${n} star${n > 1 ? 's' : ''}`}>★</button>
      ))}
    </span>
  );
}

/** The library and the inbox in one list: "New" is what has arrived and not been decided on yet. */
export function TrackList(p: Props) {
  const { state, tracks, filter } = p;
  const set = (patch: Partial<Filter>) => p.onFilter({ ...filter, ...patch });
  const selectedRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => { selectedRow.current?.scrollIntoView({ block: 'nearest' }); }, [p.selectedId]);

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <div className="shrink-0 flex items-center gap-2 px-4 h-11 border-b border-line">
        <button className={`chip ${filter.view === 'new' ? 'chip-on' : ''}`} onClick={() => set({ view: 'new' })}>New <span className="opacity-70">{state.counts.fresh}</span></button>
        <button className={`chip ${filter.view === 'all' ? 'chip-on' : ''}`} onClick={() => set({ view: 'all' })}>All <span className="opacity-70">{state.counts.total}</span></button>
        <select className="field h-7 max-w-[190px] font-mono text-[12px]" value={filter.tag} onChange={e => set({ tag: e.target.value })} aria-label="Tag">
          <option value="">Any tag</option>
          {state.tags.map(t => <option key={t.value} value={t.value}>{t.value} ({t.count})</option>)}
        </select>
        <select className="field h-7 max-w-[170px]" value={filter.genre} onChange={e => set({ genre: e.target.value })} aria-label="Genre">
          <option value="">Any genre</option>
          {p.genres.map(g => <option key={g.value} value={g.value}>{g.value === 'Unknown' ? 'No genre' : g.value} ({g.count})</option>)}
        </select>
        <input className="field h-7 flex-1 min-w-[80px] select-text" placeholder="Search" value={filter.search} onChange={e => set({ search: e.target.value })} />
        {filter.view === 'new' && tracks.length > 0 &&
          <button className="btn h-7" onClick={() => p.onKeep(tracks.map(t => t.track_id))}>Keep all {tracks.length}</button>}
      </div>
      <div className="flex-1 overflow-y-auto">
        {tracks.length === 0 ? (
          <div className="h-full flex items-center justify-center text-text-faint px-8 text-center">
            {filter.view === 'new' && !filter.search && !filter.tag && !filter.genre
              ? 'Nothing waiting. Paste a playlist link above to get new music.'
              : state.counts.total === 0 ? 'No tracks yet. Paste a playlist link above to get your first ones.' : 'No tracks match.'}
          </div>
        ) : (
          <table className="tracks w-full table-fixed border-collapse">
            <thead className="sticky top-0 bg-ink-900 z-10">
              <tr className="label text-left h-8">
                <th className="font-normal pl-4">Track</th>
                <th className="col-genre font-normal w-[150px]">Genre</th>
                <th className="col-tag font-normal w-[130px]">Tag</th>
                <th className="font-normal w-[52px] text-right">BPM</th>
                <th className="font-normal w-[44px] text-center">Key</th>
                <th className="col-energy font-normal w-[60px]">Energy</th>
                <th className="font-normal w-[84px]">Rating</th>
                <th className="w-[128px]" />
              </tr>
            </thead>
            <tbody>
              {tracks.map(t => {
                const on = t.track_id === p.selectedId;
                const waiting = t.is_analyzed === 0 || (t.is_analyzed === 1 && !t.has_grid);
                return (
                  <tr key={t.track_id} ref={on ? selectedRow : undefined} onClick={() => p.onSelect(t)} onDoubleClick={() => p.onReveal(t)}
                    className={`group h-11 border-t border-line/50 cursor-default ${on ? 'bg-ink-700' : 'hover:bg-ink-800'}`}>
                    <td className="pl-4 pr-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-3 text-[10px] shrink-0 ${t.track_id === p.playingId ? 'text-accent' : 'text-transparent'}`}>▶</span>
                        <div className="min-w-0">
                          <div className="truncate">{t.title}{t.status === 'new' && filter.view === 'all' && <span className="ml-2 text-[10px] text-accent uppercase tracking-wider">new</span>}</div>
                          <div className="truncate text-[11px] text-text-dim">{t.artist}</div>
                        </div>
                      </div>
                    </td>
                    <td onClick={e => e.stopPropagation()}>
                      <select className={`bg-transparent outline-none w-full truncate cursor-pointer hover:text-accent ${t.genre_primary ? 'text-text-dim' : 'text-star'}`}
                        value={state.genres.includes(t.genre_primary ?? '') ? t.genre_primary : ''} onChange={e => e.target.value && p.onGenre(t, e.target.value)} aria-label="Genre">
                        <option value="" disabled>{t.genre_primary || 'No genre'}</option>
                        {state.genres.map(g => <option key={g} value={g}>{g}</option>)}
                      </select>
                    </td>
                    <td className="truncate font-mono text-[11px] text-text-dim pr-2">{t.grouping}</td>
                    <td className="text-right font-mono text-[12px]">{t.bpm ? t.bpm.toFixed(0) : <span className="text-text-faint">{t.is_analyzed === -1 ? '!' : waiting ? '…' : ''}</span>}</td>
                    <td className="text-center font-mono text-[12px]">{t.key_camelot}</td>
                    <td className="col-energy">{t.energy != null && <div className="w-10 h-1 rounded bg-ink-600 overflow-hidden"><div className="h-full bg-text-dim" style={{ width: `${Math.round(Math.max(0, Math.min(1, t.energy)) * 100)}%` }} /></div>}</td>
                    <td><Stars value={t.rating} onChange={n => p.onRate(t, n)} /></td>
                    <td className="pr-3 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                      <span className={on ? '' : 'opacity-0 group-hover:opacity-100'}>
                        {t.status === 'new' && <button className="chip h-6 mr-1 hover:text-good" onClick={() => p.onKeep([t.track_id])} title="Keep (K)">Keep</button>}
                        <button className="chip h-6 hover:text-bad" onClick={() => p.onDrop(t)} title={`Drop: to the ${TRASH}, never downloaded again (D)`}>Drop</button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
