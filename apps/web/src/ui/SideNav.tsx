import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

export interface SideNavItem {
  to: string;
  label: string;
  icon?: ReactNode;
  /** Only this exact address marks the link as current (for "/"). */
  end?: boolean;
}

/**
 * The studio's side bar. NavLink puts aria-current="page" on the link for the screen being shown, so
 * screen readers announce where you are and the styles can mark it.
 */
export function SideNav({
  label,
  items,
  header,
  footer,
}: {
  label: string;
  items: readonly SideNavItem[];
  header?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <aside className="ui-sidenav">
      {header}
      <nav aria-label={label}>
        <ul>
          {items.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.end} title={item.label}>
                {item.icon}
                <span className="ui-sidenav-label">{item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {footer}
    </aside>
  );
}
