import type { ReactNode } from 'react';

export type StatusTone = 'ink' | 'talking' | 'booked' | 'muted' | 'alert';

/** A coloured dot before a status word. The word carries the meaning; the dot only helps scanning. */
export function StatusDot({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className={`ui-status ui-status-${tone}`}>
      <span className="ui-status-dot" aria-hidden="true" />
      {children}
    </span>
  );
}
