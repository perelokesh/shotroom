import type { ReactNode } from 'react';

/**
 * A chip that is on or off, such as one photographer on an event. A real button: Tab reaches it, Space
 * and Enter flip it, and screen readers hear "pressed" or "not pressed" from aria-pressed.
 */
export function ChipToggle({
  pressed,
  onChange,
  children,
  disabled,
}: {
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="ui-chip-toggle"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => onChange(!pressed)}
    >
      {children}
    </button>
  );
}

/** A chip that only shows a name, such as a photographer in a table. */
export function Chip({ children }: { children: ReactNode }) {
  return <span className="ui-chip">{children}</span>;
}
