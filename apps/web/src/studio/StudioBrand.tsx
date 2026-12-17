import { PRODUCT_NAME } from '@shotroom/shared/brand';
import type { CSSProperties } from 'react';

/**
 * The studio's name with its logo, as the admin header and the client gallery show it. Without a
 * logo, the first letter of the name stands in, so the header keeps its shape.
 */
export function StudioMark({
  name,
  logoUrl,
  size = 'md',
}: {
  name: string;
  logoUrl: string | null;
  size?: 'md' | 'lg';
}) {
  return (
    <span className={`studio-mark studio-mark-${size}`}>
      {logoUrl ? (
        <img className="studio-logo" src={logoUrl} alt="" />
      ) : (
        <span className="studio-logo studio-logo-empty" aria-hidden="true">
          {name.trim().charAt(0).toUpperCase() || '·'}
        </span>
      )}
      <span className="studio-name">{name}</span>
    </span>
  );
}

/** The one line of the platform a studio's pages carry. */
export function PoweredBy() {
  return <footer className="powered-by">Powered by {PRODUCT_NAME}</footer>;
}

/**
 * The studio's accent as a CSS variable. Only buttons and links read it (see styles.css), so a
 * studio colour never changes text, backgrounds or the photos' frame. Null keeps the default.
 */
export function accentStyle(accent: string | null | undefined): CSSProperties | undefined {
  return accent ? ({ '--studio-accent': accent } as CSSProperties) : undefined;
}
