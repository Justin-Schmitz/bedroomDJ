import { ReactNode } from 'react';
import { AppState } from '../api';
import { Sheet } from './Sheet';

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <div className="flex gap-3 mb-4">
    <div className="w-6 h-6 rounded-full bg-accent text-ink-900 font-semibold flex items-center justify-center shrink-0 text-[12px]">{n}</div>
    <div><div className="font-medium text-[14px] mb-0.5">{title}</div><div className="text-text-dim leading-relaxed">{children}</div></div>
  </div>
);
const Key = ({ children }: { children: ReactNode }) => <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-ink-600 text-text">{children}</span>;

/** Shown on the first start, and from Help: the whole app in three steps. */
export function Welcome({ state, onClose, onSettings }: { state: AppState; onClose: () => void; onSettings: () => void }) {
  return (
    <Sheet title="How bedroomDJ works" onClose={onClose} width={600}>
      <Step n={1} title="Get music">
        Paste a YouTube or Spotify playlist link at the top, give it a tag (like <span className="font-mono text-[12px]">xmas_party_2026</span>) and press Get.
        The tracks are downloaded, sorted into genre folders in <span className="font-mono text-[12px]">{state.library}</span> and analysed for tempo and key. Nothing else to do.
      </Step>
      <Step n={2} title="Pick what you like">
        New tracks wait under <b className="text-text font-medium">New</b>. Click one to hear it, then <Key>K</Key> keep, <Key>D</Key> drop or <Key>1</Key>–<Key>5</Key> stars.
        A dropped track goes to the Trash and is never downloaded again.
      </Step>
      <Step n={3} title="Build a set">
        On the right, choose a tag and press Build set. <b className="text-text font-medium">All tracks</b> orders everything with that tag;{' '}
        <b className="text-text font-medium">Beat-matched</b> picks one tempo for the length you want. Export it for rekordbox or openDJ.
      </Step>
      <div className="rounded-lg bg-ink-900 border border-line p-3 text-text-dim leading-relaxed mb-4">
        <div className="text-text font-medium mb-1">Backup (optional)</div>
        A backup is a second copy of your library in another folder, usually on an external disk or a network drive (NAS).
        Every new track is copied there too, and you can pull tracks back from it later. The <i>share address</i> is only for a network drive:
        it lets the app connect the drive for you. {state.backup.set
          ? <>Yours is set to <span className="font-mono text-[12px]">{state.backup.folder}</span>.</>
          : <>None is set: the app uses just your library and downloads folders.</>}
      </div>
      <div className="flex items-center gap-2">
        <span className="flex-1 text-text-faint text-[12px]">Folders and backup are in Settings. This page is under Help.</span>
        <button className="btn" onClick={onSettings}>Settings</button>
        <button className="btn-go" onClick={onClose}>Start</button>
      </div>
    </Sheet>
  );
}
