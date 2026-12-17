import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';

type Variant = 'primary' | 'ghost';

const className = (variant: Variant, extra?: string) =>
  ['ui-button', variant === 'ghost' ? 'ui-button-ghost' : '', extra ?? '']
    .filter(Boolean)
    .join(' ');

/** A real button. Primary is filled with ink; ghost is outlined, for the second choice. */
export function Button({
  variant = 'primary',
  type = 'button',
  className: extra,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type={type} className={className(variant, extra)} {...props} />;
}

/** A link that looks like a button, for moving to another screen. */
export function ButtonLink({
  variant = 'primary',
  className: extra,
  children,
  ...props
}: LinkProps & { variant?: Variant; children: ReactNode }) {
  return (
    <Link className={className(variant, extra)} {...props}>
      {children}
    </Link>
  );
}
