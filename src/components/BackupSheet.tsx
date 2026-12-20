import { useState } from 'react';
import { api, AppState, errorText, Reply } from '../api';
import { Sheet } from './Sheet';

/** The second copy of the library: connect it, bring it up to date, pull tracks back from it. */
export function BackupSheet({ state, onClose, onChanged }: { state: AppState; onClose: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState('');
  const [output, setOutput] = useState('');
  const [words, setWords] = useState('');
  const [found, setFound] = useState(false);
  const { backup } = state;

  const run = async (what: string, fn: () => Promise<Reply>, after?: (r: Reply) => void) => {
    setBusy(what); setOutput('');
    try { const r = await fn(); setOutput(r.output ?? ''); after?.(r); } catch (e) { setOutput(errorText(e)); }
    setBusy(''); onChanged();
  };

  return (
    <Sheet title="Backup" onClose={onClose} width={640}>
      {!backup.set ? <p className="text-text-dim">No backup folder is set. Add one in Settings.</p> : <>
        <div className="flex items-center gap-2 mb-4">
          <span className={`w-2 h-2 rounded-full ${backup.connected ? 'bg-good' : 'bg-text-faint'}`} />
          <span className="flex-1 truncate font-mono text-[12px]">{backup.folder}</span>
          <span className="text-text-dim">{backup.connected ? 'Connected' : 'Not connected'}</span>
        </div>
        <div className="flex gap-2 mb-5">
          {!backup.connected && backup.canConnect && <button className="btn" disabled={!!busy} onClick={() => void run('connect', api.backupConnect)}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>}
          <button className="btn" disabled={!!busy || !backup.connected} onClick={() => void run('backup', api.backupRun)} title="Copies every library track the backup does not have yet">
            {busy === 'backup' ? 'Backing up…' : 'Back up now'}
          </button>
        </div>
        <div className="label mb-2">Restore from the backup</div>
        <div className="flex gap-2">
          <input className="field flex-1 select-text" placeholder="Words from the artist, title or genre folder" value={words} disabled={!!busy}
            onChange={e => { setWords(e.target.value); setFound(false); }}
            onKeyDown={e => { if (e.key === 'Enter' && words.trim() && backup.connected) void run('find', () => api.backupFind(words), r => setFound(r.ok)); }} />
          <button className="btn" disabled={!!busy || !words.trim() || !backup.connected} onClick={() => void run('find', () => api.backupFind(words), r => setFound(r.ok))}>{busy === 'find' ? 'Looking…' : 'Find'}</button>
          <button className="btn-go" disabled={!!busy || !found} onClick={() => void run('restore', () => api.backupRestore(words), () => setFound(false))}>{busy === 'restore' ? 'Copying…' : 'Copy to library'}</button>
        </div>
      </>}
      {output && <pre className="mt-4 max-h-72 overflow-auto p-3 rounded-md bg-ink-900 text-[11px] font-mono text-text-dim whitespace-pre-wrap">{output}</pre>}
    </Sheet>
  );
}
