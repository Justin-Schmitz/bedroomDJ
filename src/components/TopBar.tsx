import { useEffect, useLayoutEffect, useState } from 'react';
import { api, AppState, errorText, Job } from '../api';
import { WINDOWS } from '../platform';

interface Props {
  state: AppState;
  /** A link pasted in the welcome, ready to get. A new object each time: the same link can come twice. */
  link: { text: string };
  job: Job | null;
  onJob: (job: Job) => void;
  onBackup: () => void;
  onSettings: () => void;
  onHelp: () => void;
}

/** Paste a link, name the tag, press Get: everything up to "analysed" follows on its own. */
export function TopBar({ state, link, job, onJob, onBackup, onSettings, onHelp }: Props) {
  const [url, setUrl] = useState('');
  const [tag, setTag] = useState('');
  const [error, setError] = useState('');
  const [showLog, setShowLog] = useState(false);
  const running = !!job && job.started && !job.done;

  useEffect(() => { if (!tag && state.month) setTag(state.month); }, [state.month]);  // eslint-disable-line

  // Before the screen is drawn: the welcome never closes onto an empty field.
  useLayoutEffect(() => { if (link.text) setUrl(link.text); }, [link]);

  const start = async () => {
    setError('');
    try {
      const reply = await api.getStart(url, tag);
      if (!reply.ok) { setError(reply.output ?? 'Could not start the download.'); return; }
      setUrl('');
      onJob(await api.getJob());
    } catch (e) { setError(errorText(e)); }
  };

  let status = '', tone = 'text-text-dim';
  if (error) { status = error; tone = 'text-bad'; }
  else if (running) {
    status = job!.phase || `Downloading ${job!.item} of ${job!.total}${job!.title ? ` · ${job!.title}` : ''} · ${Math.round(job!.pct)}%`;
    tone = 'text-accent';
  } else if (job?.started && job.done) {
    const lines = (job.summary || job.output || '').split('\n').map(l => l.trim()).filter(Boolean);
    status = lines.find(l => /tracks changed|filed into/.test(l)) ?? (job.saved ? `${job.saved} downloaded.` : lines[lines.length - 1] ?? 'Nothing new to download.');
    if (!job.ok || !job.filed_ok) tone = 'text-star';
  }
  const a = state.activity;
  const side = a.engine === 'error' ? a.engineError
    : a.engine === 'starting' ? 'Getting ready to analyse…'
      : state.counts.waiting > 0 ? `Analysing · ${state.counts.waiting} to go`
        : state.counts.failed > 0 ? `${state.counts.failed} could not be analysed` : '';
  const problem = state.problems[0];

  return (
    <div className="shrink-0 border-b border-line bg-ink-800">
      {/* Room for the window buttons: on the left on a Mac, on the right on Windows. */}
      <div className={`drag flex items-center gap-2 h-[52px] ${WINDOWS ? 'pl-4 pr-[150px]' : 'pl-[84px] pr-3'}`}>
        <span className="font-semibold tracking-tight text-[15px] mr-2">bedroom<span className="text-accent">DJ</span></span>
        <input className="field no-drag flex-1 min-w-0 select-text" placeholder="Paste a YouTube or Spotify link or playlist" value={url}
          onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && url.trim() && !running) void start(); }} disabled={running} />
        <input className="field no-drag w-44 select-text font-mono text-[12px]" placeholder="tag" title="Written to each track's Grouping and Comment" value={tag}
          onChange={e => setTag(e.target.value)} disabled={running} />
        {running
          ? <button className="btn no-drag" onClick={() => void api.getStop()}>Stop</button>
          : <button className="btn-go no-drag" disabled={!url.trim()} onClick={() => void start()}>Get</button>}
        {state.backup.set && <button className={`chip no-drag ${state.backup.connected ? 'text-good hover:text-good' : ''}`} onClick={onBackup} title={state.backup.folder || 'No backup folder set'}>
          <span className={`w-1.5 h-1.5 rounded-full ${state.backup.connected ? 'bg-good' : 'bg-text-faint'}`} />Backup
        </button>}
        <button className="chip no-drag" onClick={onSettings} aria-label="Settings">Settings</button>
        <button className="chip no-drag" onClick={onHelp}>Help</button>
      </div>
      {(status || side || problem) && (
        <div className="flex items-center gap-3 px-4 h-7 text-[12px] border-t border-line/60">
          {running && <div className="w-24 h-1 rounded bg-ink-600 overflow-hidden shrink-0"><div className="h-full bg-accent" style={{ width: `${job!.phase ? 100 : job!.pct}%` }} /></div>}
          <span className={`truncate ${tone}`}>{status || problem}</span>
          {job?.started && <button className="text-text-faint hover:text-text shrink-0" onClick={() => setShowLog(v => !v)}>{showLog ? 'Hide log' : 'Log'}</button>}
          <span className={`ml-auto shrink-0 ${a.engine === 'error' ? 'text-bad' : 'text-text-dim'}`}>{side}</span>
        </div>
      )}
      {showLog && job && <pre className="max-h-48 overflow-auto px-4 py-2 text-[11px] font-mono text-text-dim bg-ink-900 border-t border-line/60 select-text whitespace-pre-wrap">{job.summary || job.output}</pre>}
    </div>
  );
}
