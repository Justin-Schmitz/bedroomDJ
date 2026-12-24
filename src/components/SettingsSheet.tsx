import { useEffect, useState } from 'react';
import { api, errorText } from '../api';
import { Sheet } from './Sheet';

type Form = Record<string, any>;

/** Folders, backup, Discogs token and the genre folders: the pipeline's own settings. */
export function SettingsSheet({ onClose, onSaved, onWelcome }: { onClose: () => void; onSaved: () => void; onWelcome: () => void }) {
  const [form, setForm] = useState<Form | null>(null);
  const [token, setToken] = useState('');
  /** Off: the app works with the library and downloads folders alone. */
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.settingsGet().then(f => { setForm(f); setUseBackup(!!String(f.backup ?? '').trim()); }).catch(e => setError(errorText(e))); }, []);
  const set = (key: string, value: unknown) => setForm(f => ({ ...f!, [key]: value }));

  const save = async () => {
    if (!form) return;
    if (useBackup && !String(form.backup ?? '').trim()) { setError('Choose the backup folder, or untick the backup.'); return; }
    setSaving(true); setError('');
    try {
      const r = await api.settingsSave({
        library: form.library, downloads: form.downloads,
        backup: useBackup ? form.backup : '', connect: useBackup ? form.connect : '',
        unsorted: form.unsorted, rejected: form.rejected, port: form.port, stars: form.stars, keep_free_gb: form.keep_free_gb,
        token, genres: form.genres, aliases: form.aliases, labels: form.labels,
      });
      if (r.ok) { onSaved(); onClose(); } else setError(r.output ?? 'Could not save.');
    } catch (e) { setError(errorText(e)); }
    setSaving(false);
  };

  const folder = (key: string, label: string, hint?: string) => (
    <div className="flex items-center gap-2 mb-2">
      <label className="w-24 text-text-dim shrink-0">{label}</label>
      <input className="field flex-1 select-text font-mono text-[12px]" value={form![key] ?? ''} placeholder={hint} onChange={e => set(key, e.target.value)} />
      <button className="btn" onClick={async () => { const picked = await api.chooseFolder(); if (picked) set(key, picked); }}>Browse</button>
    </div>
  );
  const lines = (key: string, label: string, hint: string, rows: number) => (
    <div className="mb-3">
      <div className="label mb-1">{label} <span className="normal-case tracking-normal text-text-faint">· {hint}</span></div>
      <textarea className="field w-full h-auto py-2 font-mono text-[12px] select-text" rows={rows} spellCheck={false} value={form![key] ?? ''} onChange={e => set(key, e.target.value)} />
    </div>
  );

  return (
    <Sheet title="Settings" onClose={onClose} width={680}>
      {!form ? <div className="text-text-dim">{error || 'Loading…'}</div> : <>
        {folder('library', 'Library')}
        {folder('downloads', 'Downloads', 'where downloads land for a moment')}
        <label className="flex items-center gap-2 mb-2 ml-[104px] cursor-pointer">
          <input type="checkbox" className="accent-[#ff7a45]" checked={useBackup} onChange={e => setUseBackup(e.target.checked)} />
          <span>Keep a second copy of the library in a backup folder</span>
        </label>
        {useBackup && <>
          {folder('backup', 'Backup', 'a folder on another disk or a network share')}
          {/* Only macOS connects a share for the app; Windows does that itself, in File Explorer. */}
          {form.mac && <div className="flex items-center gap-2 mb-2">
            <label className="w-24 text-text-dim shrink-0">Share address</label>
            <input className="field flex-1 select-text font-mono text-[12px]" value={form.connect ?? ''} placeholder="Optional, to connect a network share: smb://name@host/share" onChange={e => set('connect', e.target.value)} />
          </div>}
        </>}
        <div className="flex items-center gap-2 mb-5">
          <label className="w-24 text-text-dim shrink-0">Discogs token</label>
          <input className="field flex-1 select-text" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)}
            placeholder={form.token_set ? 'A token is set. Paste another to replace it.' : 'Optional: gives much better genres'} />
        </div>
        {lines('genres', 'Genres', 'Genre = folder inside the library', 8)}
        {lines('aliases', 'Other names for a genre', 'name = genre', 4)}
        {lines('labels', 'Labels and channels', 'label = genre', 4)}
        <div className="flex items-center gap-3 mt-2">
          <button className="text-text-dim hover:text-text shrink-0" onClick={onWelcome}>Show the welcome again</button>
          <span className="flex-1 text-bad text-[12px]">{error}</span>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn-go" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </>}
    </Sheet>
  );
}
