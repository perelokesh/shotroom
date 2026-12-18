import { useEffect, type ReactNode } from 'react';

const NARROW = '(width < 64rem)';

/**
 * A side panel that becomes a sheet over the page on phones and tablets (below 64rem): full screen
 * on a phone, a drawer from the right on a tablet, with a backdrop that closes it. On a desktop it
 * stays in the page's side column. The panel itself (its `ui-sheet` class, its heading, Close and
 * Escape) is the child's; this adds the backdrop and keeps the page behind from scrolling.
 */
export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia(NARROW).matches) return;
    document.body.classList.add('ui-sheet-open');
    return () => document.body.classList.remove('ui-sheet-open');
  }, []);
  return (
    <>
      <div className="ui-sheet-backdrop" aria-hidden="true" onClick={onClose} />
      {children}
    </>
  );
}
