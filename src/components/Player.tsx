import { clock } from '../api';
import { Player as PlayerState } from '../usePlayer';

/** The audition strip: play, scrub, jump to Intro / Drop / Outro. */
export function Player({ player }: { player: PlayerState }) {
  const { track, playing, time, duration, cues, error } = player;
  const at = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    player.seek(((clientX - r.left) / r.width) * duration);
  };
  return (
    <div className="shrink-0 h-14 border-t border-line bg-ink-800 flex items-center gap-3 px-4">
      <button className="w-8 h-8 rounded-full bg-ink-600 hover:bg-ink-500 disabled:opacity-40 text-[11px]" disabled={!track} onClick={player.toggle} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '❚❚' : '▶'}
      </button>
      <div className="w-64 min-w-0">
        {track ? <>
          <div className="truncate">{track.title}</div>
          <div className="truncate text-[11px] text-text-dim">{error || track.artist}</div>
        </> : <div className="text-text-faint">Click a track to hear it</div>}
      </div>
      <span className="text-[11px] font-mono text-text-dim w-10 text-right">{clock(time * 1000)}</span>
      <div className="relative flex-1 h-6 flex items-center cursor-pointer" onMouseDown={e => duration && at(e.clientX, e.currentTarget)}>
        <div className="w-full h-1 rounded bg-ink-600 overflow-hidden"><div className="h-full bg-accent" style={{ width: duration ? `${(time / duration) * 100}%` : 0 }} /></div>
        {duration > 0 && cues.map(c => (
          <div key={c.label} className="absolute top-0.5 w-px h-5 bg-text-dim" style={{ left: `${Math.min(100, (c.position_ms / 1000 / duration) * 100)}%` }} />
        ))}
      </div>
      <span className="text-[11px] font-mono text-text-dim w-10">{clock(duration * 1000)}</span>
      <div className="flex gap-1">
        {['Intro', 'Drop', 'Outro'].map(label => {
          const cue = cues.find(c => c.label === label);
          return <button key={label} className="chip h-6 text-[11px] disabled:opacity-30" disabled={!cue} onClick={() => cue && player.seek(cue.position_ms / 1000)}>{label}</button>;
        })}
      </div>
      <span className="text-[11px] text-text-faint whitespace-nowrap hidden xl:block">Space play · K keep · D drop · 1–5 stars · ↑↓ move</span>
    </div>
  );
}
