import { ReactNode, useEffect } from 'react';

/** A panel over the main screen; Escape or a click outside closes it. */
export function Sheet({ title, onClose, children, width = 560 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-20 bg-black/60 flex items-start justify-center pt-16" onMouseDown={onClose}>
      <div className="bg-ink-800 border border-line rounded-xl shadow-2xl max-h-[80vh] flex flex-col" style={{ width }} onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 h-12 border-b border-line shrink-0">
          <span className="font-medium text-[14px]">{title}</span>
          <button className="text-text-dim hover:text-text text-lg leading-none" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="p-5 overflow-y-auto select-text">{children}</div>
      </div>
    </div>
  );
}
