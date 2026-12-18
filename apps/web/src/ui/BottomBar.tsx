import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import type { SideNavItem } from './SideNav';

/**
 * The phone's navigation: four places and "More", fixed to the bottom of the screen. More opens a
 * short list (the rest of the places, and whatever `more` adds, such as Sign out) that Escape or a
 * second tap closes. Hidden on wide screens, where the side bar shows everything.
 */
export function BottomBar({
  label,
  items,
  moreItems,
  more,
  moreLabel,
}: {
  label: string;
  items: readonly SideNavItem[];
  moreItems: readonly SideNavItem[];
  more?: ReactNode;
  moreLabel: string;
}) {
  const location = useLocation();
  // The screen More was opened on: a move to another screen closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === location.pathname;
  const setOpen = (next: boolean) => setOpenOn(next ? location.pathname : null);
  const button = useRef<HTMLButtonElement>(null);
  const moreCurrent = moreItems.some((item) => location.pathname.startsWith(item.to));

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenOn(null);
        button.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <nav aria-label={label} className="ui-bottombar">
      {open && (
        <div id="bottombar-more" className="ui-bottombar-more">
          <ul>
            {moreItems.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to}>
                  {item.icon}
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
          {more}
        </div>
      )}
      <ul className="ui-bottombar-items">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end={item.end}>
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          </li>
        ))}
        <li>
          <button
            ref={button}
            type="button"
            aria-expanded={open}
            aria-controls="bottombar-more"
            className={moreCurrent ? 'current' : undefined}
            onClick={() => setOpen(!open)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M5 12h.01M12 12h.01M19 12h.01" />
            </svg>
            <span>{moreLabel}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
