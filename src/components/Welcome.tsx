import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from '../api';

/** Where the app keeps music until another folder is picked: shown in words, never as a path. */
const DEFAULT_LIBRARY = /^~[\\/]Music[\\/]DJ$/;
const STEPS = 4;

/** The settings' own sentences name folders the welcome does not talk about. */
const plain = (message: string) =>
  /backup folder and the library folder/.test(message) ? 'The backup has to be in a different place from your music folder. Pick another one.'
    : /downloads folder must not be inside/.test(message) ? 'New music arrives in your Downloads folder first. Pick a music folder somewhere else.'
      : message;

const Screen = ({ title, children }: { title: string; children: ReactNode }) => (
  <>
    <h1 id="welcome-title" className="text-[26px] leading-tight font-semibold tracking-tight mb-3">{title}</h1>
    {children}
  </>
);
const Text = ({ children }: { children: ReactNode }) => <p className="text-[15px] leading-relaxed text-text-dim">{children}</p>;

/**
 * The first start, one screen at a time; also under Help. It sets the music folder and the
 * backup folder and nothing else: every other setting is sent back exactly as it was read,
 * and nothing is saved when neither folder changed.
 */
export function Welcome({ onClose }: { onClose: (link: string) => void }) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const [library, setLibrary] = useState('');
  const [backup, setBackup] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.settingsGet().then(f => { setForm(f); setLibrary(f.library); setBackup(f.backup ?? ''); }).catch(e => setError(errorText(e)));
  }, []);
  useEffect(() => { if (step !== 1) panel.current?.focus(); }, [step]);

  /** Saves the two folders if they changed; returns what went wrong, or ''. */
  const save = useCallback(async (from: Record<string, any>, folders: { library: string; backup: string }): Promise<string> => {
    if (from.exists && folders.library === from.library && folders.backup === (from.backup ?? '')) return '';
    try {
      const r = await api.settingsSave({ ...from, ...folders });
      if (!r.ok) return plain(r.output ?? 'Could not save.');
      setForm({ ...from, ...folders, exists: true });
      return '';
    } catch (e) { return errorText(e); }
  }, []);

  const next = useCallback(async () => {
    if (saving || !form) return;
    if (step === STEPS - 1) { onClose(link.trim()); return; }
    if (step === 0) {
      setSaving(true); setError('');
      const problem = await save(form, { library, backup });
      setSaving(false);
      if (problem) { setError(problem); return; }
    }
    setStep(step + 1);
  }, [saving, form, step, link, library, backup, save, onClose]);

  /** Leaves at once. On the very first start the app still needs its folders: the ones picked, else the usual ones. */
  const skip = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    const from = form ?? await api.settingsGet().catch(() => null);
    if (from && !from.exists) {
      if (await save(from, { library: library || from.library, backup })) await save(from, { library: from.library, backup: '' });
    }
    onClose(link.trim());
  }, [saving, form, link, library, backup, save, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault();       // Enter goes on, whichever button was clicked last
      if (e.key === 'Enter') void next(); else void skip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, skip]);

  const pickBackup = async () => {
    const picked = await api.chooseFolder();
    if (picked) { setBackup(picked); setError(''); }
  };
  const pickLibrary = async () => {
    const picked = await api.chooseFolder();
    if (!picked) return;
    if (await api.onNetwork(picked)) { setError('That folder is on a network drive, which would make the app slow. Pick one on this computer, and use the network drive as your backup.'); return; }
    setLibrary(picked); setError('');
  };

  return (
    <div className="fixed inset-0 z-20 bg-ink-900 flex flex-col" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div className="drag h-[52px] shrink-0" />
      <div className="flex-1 min-h-0 flex items-center justify-center pb-[52px]">
        <div ref={panel} tabIndex={-1} className="w-[560px] h-[400px] bg-ink-800 border border-line rounded-xl shadow-2xl flex flex-col outline-none">
          <div className="flex-1 min-h-0 overflow-y-auto px-10 pt-10">
            {step === 0 && <Screen title="Do you have a backup?">
              <Text>Your music lives on this computer, so the app stays fast. A backup drive or network drive is an optional second copy.</Text>
              <div className="mt-6 rounded-lg bg-ink-900 border border-line p-4 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-[14px]">{backup ? 'Your backup' : 'Yes, I have a backup drive'}</div>
                  <div className="text-text-dim truncate select-text" title={backup}>{backup || 'No, or not sure? Just press Next.'}</div>
                </div>
                <button className="btn" disabled={!form || saving} onClick={() => void pickBackup()}>{backup ? 'Change' : 'Browse'}</button>
              </div>
              {form && <div className="mt-3 text-text-dim flex gap-1.5 min-w-0">
                <span className="truncate" title={DEFAULT_LIBRARY.test(library) ? '' : library}>
                  {DEFAULT_LIBRARY.test(library) ? 'New music goes into “DJ” in your Music folder.' : <>Your music folder: <span className="text-text select-text">{library}</span></>}
                </span>
                <button className="text-accent hover:underline shrink-0" disabled={saving} onClick={() => void pickLibrary()}>Change</button>
              </div>}
              {error && <div className="mt-3 text-bad select-text" role="alert">{error}</div>}
            </Screen>}
            {step === 1 && <Screen title="Find a YouTube or Spotify playlist">
              <Text>Paste the link, that is all. You can also do it later, at the top of the app.</Text>
              <input className="field w-full h-10 mt-6 text-[14px] select-text" autoFocus placeholder="Paste a link" aria-label="Playlist link"
                value={link} onChange={e => setLink(e.target.value)} />
            </Screen>}
            {step === 2 && <Screen title="Keep the tracks you like and tag them">
              <Text>Click a new track to hear it, then press <b className="text-text font-medium">Keep</b> or <b className="text-text font-medium">Drop</b>. Give each batch a tag, such as “summer party”, to find it again later.</Text>
            </Screen>}
            {step === 3 && <Screen title="Build a set and export it">
              <Text>Choose a tag and press <b className="text-text font-medium">Build set</b>: the tracks are put in an order that mixes well. Then export it for rekordbox or your other DJ software.</Text>
            </Screen>}
          </div>
          <div className="shrink-0 h-16 px-6 border-t border-line flex items-center">
            <div className="w-[170px]">
              {step < STEPS - 1 && <button className="text-text-dim hover:text-text px-2 h-8" disabled={saving} onClick={() => void skip()}>Skip</button>}
            </div>
            <div className="flex-1 flex justify-center gap-2" role="img" aria-label={`Step ${step + 1} of ${STEPS}`}>
              {Array.from({ length: STEPS }, (_, i) => <span key={i} className={`w-2 h-2 rounded-full ${i === step ? 'bg-accent' : 'bg-ink-500'}`} />)}
            </div>
            <div className="w-[170px] flex justify-end gap-2">
              {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
              <button className="btn-go" disabled={!form || saving} onClick={() => void next()}>{saving ? 'Saving…' : step === STEPS - 1 ? 'Start' : 'Next'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
