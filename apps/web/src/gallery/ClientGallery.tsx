import type { DownloadQuality, GalleryPhoto, GalleryResponse } from '@shotroom/shared';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { DownloadButtons } from '../shares/DownloadButtons';
import {
  QUALITY_LABELS,
  RequestError,
  clientDownload,
  type GalleryKey,
  fetchGallery,
  formatDay,
  identify,
  saveFile,
  setLike,
  whenReady,
} from '../shares/api';
import { PoweredBy, StudioMark, accentStyle } from '../studio/StudioBrand';
import { GALLERY_LAYOUT, masonryLayout } from './layout';
import { rememberAskedForName, visitorId, wasAskedForName } from './visitor';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; gallery: GalleryResponse }
  | { kind: 'error'; title: string; message: string };

/** Narrow screens get a tighter gap, so two columns still leave room for the photos. */
const NARROW = 640;

/**
 * The files the browser may choose from for one photo. It picks the smallest one that is sharp at
 * the tile's size on this screen: usually the thumbnail on an ordinary screen and the grid image on
 * a sharp one. The preview is the fallback for a photo that has no grid image yet.
 */
export function photoSources(photo: GalleryPhoto): string | undefined {
  const sources = [
    photo.thumbnailWidth ? `${photo.thumbnailUrl} ${photo.thumbnailWidth}w` : null,
    photo.gridUrl && photo.gridWidth ? `${photo.gridUrl} ${photo.gridWidth}w` : null,
    photo.previewWidth ? `${photo.previewUrl} ${photo.previewWidth}w` : null,
  ].filter(Boolean);
  return sources.length > 0 ? sources.join(', ') : undefined;
}

/**
 * What a client sees at /s/:token (or /g/:slug/s/:token): the studio's photos, large, with likes and
 * downloads. No login. The page shows the studio, not the platform.
 */
export function ClientGallery() {
  const { token: rawToken = '', slug } = useParams();
  // One object for the API calls, stable while the address stays the same.
  const token = useMemo<GalleryKey>(() => ({ token: rawToken, slug }), [rawToken, slug]);
  const visitor = useMemo(() => visitorId(), []);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [open, setOpen] = useState<number | null>(null);
  // After the first like or download, the client is asked (once) for a name for the studio.
  const [askingName, setAskingName] = useState(false);
  const acted = useCallback(() => {
    if (state.kind === 'ready' && !state.gallery.visitorName && !wasAskedForName()) {
      setAskingName(true);
    }
  }, [state]);

  useEffect(() => {
    const controller = new AbortController();
    fetchGallery(token, visitor, controller.signal)
      .then((gallery) => {
        setState({ kind: 'ready', gallery });
        document.title = `${gallery.name} · ${gallery.studio.displayName}`;
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        const gone = failure instanceof RequestError && failure.status === 410;
        const missing = failure instanceof RequestError && failure.status === 404;
        setState({
          kind: 'error',
          title: gone
            ? 'This gallery has closed'
            : missing
              ? 'Gallery not found'
              : 'Gallery not available',
          message:
            failure instanceof Error
              ? failure.message
              : 'The gallery could not be loaded. Try again.',
        });
      });
    return () => controller.abort();
  }, [token, visitor]);

  // The heart turns at once; if saving fails it turns back.
  const toggleLike = useCallback(
    (photoId: string) => {
      const mark = (liked: boolean) =>
        setState((current) =>
          current.kind !== 'ready'
            ? current
            : {
                ...current,
                gallery: {
                  ...current.gallery,
                  photos: current.gallery.photos.map((photo) =>
                    photo.id === photoId ? { ...photo, liked } : photo,
                  ),
                },
              },
        );
      const photo = state.kind === 'ready' && state.gallery.photos.find((p) => p.id === photoId);
      if (!photo) return;
      const liked = !photo.liked;
      mark(liked);
      setLike(token, photoId, visitor, liked).catch(() => mark(!liked));
      if (liked) acted();
    },
    [state, token, visitor, acted],
  );

  if (state.kind === 'loading') {
    return (
      <main className="gallery-page">
        <p className="muted">Opening the gallery…</p>
      </main>
    );
  }
  if (state.kind === 'error') {
    return (
      <main className="gallery-page gallery-message">
        <h1>{state.title}</h1>
        <p>{state.message}</p>
      </main>
    );
  }

  const { gallery } = state;
  const count = gallery.photos.length === 1 ? '1 photo' : `${gallery.photos.length} photos`;
  const liked = gallery.photos.filter((photo) => photo.liked).length;
  const { studio } = gallery;
  return (
    <main className="gallery-page" style={accentStyle(studio.accentColor)}>
      <header className="gallery-head">
        <div className="gallery-studio-row">
          <StudioMark name={studio.displayName} logoUrl={studio.logoUrl} />
          {studio.tagline && <p className="gallery-tagline">{studio.tagline}</p>}
        </div>
        <h1>{gallery.name}</h1>
        <p className="gallery-meta">
          {count}
          {liked > 0 ? ` · ${liked} liked` : ''}
          {gallery.expiresAt ? ` · Open until ${formatDay(gallery.expiresAt)}` : ''}
          {gallery.visitorName ? ` · Your likes are saved as ${gallery.visitorName}` : ''}
        </p>
      </header>
      {askingName && (
        <NameCard
          studioName={studio.displayName}
          onSave={async (details) => {
            const name = await identify(token, visitor, details);
            rememberAskedForName();
            setAskingName(false);
            setState((current) =>
              current.kind === 'ready'
                ? { ...current, gallery: { ...current.gallery, visitorName: name } }
                : current,
            );
          }}
          onSkip={() => {
            rememberAskedForName();
            setAskingName(false);
          }}
        />
      )}
      {gallery.photos.length === 0 ? (
        <p className="muted">There are no photos in this gallery yet.</p>
      ) : (
        <PhotoGrid
          token={token}
          photos={gallery.photos}
          downloads={gallery.downloads}
          onOpen={setOpen}
          onLike={toggleLike}
          onDownload={acted}
        />
      )}
      {open !== null && gallery.photos[open] && (
        <Lightbox
          token={token}
          photos={gallery.photos}
          index={open}
          downloads={gallery.downloads}
          onMove={setOpen}
          onLike={toggleLike}
          onClose={() => setOpen(null)}
        />
      )}
      <PoweredBy />
    </main>
  );
}

/**
 * Photos at their own proportions in columns. Each is placed by `masonryLayout`, so the page reads
 * left to right in the studio's order, and the list order is the reading order for screen readers.
 */
function PhotoGrid({
  token,
  photos,
  downloads,
  onOpen,
  onLike,
  onDownload,
}: {
  token: GalleryKey;
  photos: GalleryPhoto[];
  downloads: readonly DownloadQuality[];
  onOpen: (index: number) => void;
  onLike: (photoId: string) => void;
  onDownload: () => void;
}) {
  const grid = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState(0);

  // Measured before the first paint, so the photos never jump into place.
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () =>
      masonryLayout(photos, width, {
        ...GALLERY_LAYOUT,
        gap: width < NARROW ? 8 : GALLERY_LAYOUT.gap,
      }),
    [photos, width],
  );
  const sizes = `${Math.ceil(layout.columnWidth)}px`;

  return (
    <ul ref={grid} className="gallery-grid" style={{ height: layout.height }}>
      {width > 0 &&
        photos.map((photo, index) => {
          const place = layout.tiles[index]!;
          return (
            <li
              key={photo.id}
              className="gallery-tile"
              data-liked={photo.liked ? '' : undefined}
              style={{ left: place.x, top: place.y, width: place.width, height: place.height }}
            >
              <button
                type="button"
                className="gallery-open"
                onClick={() => onOpen(index)}
                aria-label={`Open photo ${index + 1} of ${photos.length}`}
              >
                <img
                  src={photo.thumbnailUrl}
                  srcSet={photoSources(photo)}
                  sizes={sizes}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              </button>
              <div className="tile-actions">
                <LikeButton liked={photo.liked} onToggle={() => onLike(photo.id)} />
                <TileDownload
                  token={token}
                  photoId={photo.id}
                  qualities={downloads}
                  onDownload={onDownload}
                />
              </div>
            </li>
          );
        })}
    </ul>
  );
}

function LikeButton({ liked, onToggle }: { liked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="tile-action like"
      aria-pressed={liked}
      aria-label={liked ? 'Liked. Remove like' : 'Like this photo'}
      title={liked ? 'Liked' : 'Like'}
      onClick={onToggle}
    >
      <HeartIcon filled={liked} />
    </button>
  );
}

/**
 * Download from the grid. With one quality allowed it starts at once; with several, a small menu
 * names them. A copy made the first time shows that it is being prepared.
 */
function TileDownload({
  token,
  photoId,
  qualities,
  onDownload,
}: {
  token: GalleryKey;
  photoId: string;
  qualities: readonly DownloadQuality[];
  onDownload: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [working, setWorking] = useState<DownloadQuality | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  // A click elsewhere or Escape closes the menu.
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setMenu(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);

  if (qualities.length === 0) return null;

  async function start(quality: DownloadQuality) {
    setMenu(false);
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setWorking(quality);
    setError(null);
    try {
      const { url } = await whenReady(clientDownload(token, photoId), quality, {
        signal: current.signal,
      });
      if (!current.signal.aborted) {
        saveFile(url);
        onDownload();
      }
    } catch (failure) {
      if (!current.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'The download did not start.');
      }
    } finally {
      if (!current.signal.aborted) setWorking(null);
    }
  }

  const single = qualities.length === 1 ? qualities[0]! : null;
  const label = working
    ? working === 'ORIGINAL'
      ? 'Starting the download'
      : 'Preparing the download'
    : single
      ? `Download, ${QUALITY_LABELS[single].toLowerCase()}`
      : 'Download';

  return (
    <div
      ref={box}
      className="tile-download"
      data-busy={working ? '' : undefined}
      data-open={menu ? '' : undefined}
    >
      <button
        type="button"
        className="tile-action"
        aria-label={label}
        title={working ? 'Preparing…' : 'Download'}
        aria-haspopup={single ? undefined : 'menu'}
        aria-expanded={single ? undefined : menu}
        disabled={working !== null}
        onClick={() => (single ? void start(single) : setMenu((shown) => !shown))}
      >
        {working ? <span className="spinner" aria-hidden="true" /> : <DownloadIcon />}
      </button>
      {menu && (
        <div className="tile-menu" role="menu">
          {qualities.map((quality) => (
            <button key={quality} type="button" role="menuitem" onClick={() => void start(quality)}>
              {QUALITY_LABELS[quality]}
            </button>
          ))}
        </div>
      )}
      <p className="tile-status" role="status">
        {working && working !== 'ORIGINAL' ? 'Preparing…' : error}
      </p>
    </div>
  );
}

/** One photo as large as the screen allows, with previous, next, like and downloads. */
function Lightbox({
  token,
  photos,
  index,
  downloads,
  onMove,
  onLike,
  onClose,
}: {
  token: GalleryKey;
  photos: GalleryPhoto[];
  index: number;
  downloads: GalleryResponse['downloads'];
  onMove: (index: number) => void;
  onLike: (photoId: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const swipeStart = useRef<number | null>(null);
  const photo = photos[index]!;
  const ask = useMemo(() => clientDownload(token, photo.id), [token, photo.id]);
  const hasPrevious = index > 0;
  const hasNext = index < photos.length - 1;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  // The next photo is fetched while this one is looked at, so moving on is instant.
  useEffect(() => {
    const next = photos[index + 1];
    if (next) new Image().src = next.previewUrl;
  }, [photos, index]);

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={`Photo ${index + 1} of ${photos.length}`}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' && hasPrevious) onMove(index - 1);
        if (event.key === 'ArrowRight' && hasNext) onMove(index + 1);
      }}
    >
      <div className="lightbox-bar">
        <span className="lightbox-count">
          {index + 1} / {photos.length}
        </span>
        <LikeButton liked={photo.liked} onToggle={() => onLike(photo.id)} />
        <DownloadButtons ask={ask} qualities={downloads} />
        <button className="lightbox-close" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
      <div
        className="lightbox-stage"
        // On phones the arrows are hidden: a sideways swipe moves to the next or previous photo.
        onTouchStart={(event) => {
          swipeStart.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          const start = swipeStart.current;
          const end = event.changedTouches[0]?.clientX;
          swipeStart.current = null;
          if (start === null || end === undefined || Math.abs(end - start) < 50) return;
          if (end < start && hasNext) onMove(index + 1);
          if (end > start && hasPrevious) onMove(index - 1);
        }}
      >
        <button
          className="lightbox-step"
          disabled={!hasPrevious}
          onClick={() => onMove(index - 1)}
          aria-label="Previous photo"
        >
          ‹
        </button>
        <img src={photo.previewUrl} alt="" />
        <button
          className="lightbox-step"
          disabled={!hasNext}
          onClick={() => onMove(index + 1)}
          aria-label="Next photo"
        >
          ›
        </button>
      </div>
    </dialog>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 15V3" />
      <path d="m7 10 5 5 5-5" />
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    </svg>
  );
}

/**
 * Asks, once, who the client is, so the studio knows whose favourites these are. Skipping is fine:
 * likes and downloads work the same either way.
 */
function NameCard({
  studioName,
  onSave,
  onSkip,
}: {
  studioName: string;
  onSave: (details: { name: string; email?: string }) => Promise<void>;
  onSkip: () => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="name-card"
      aria-labelledby="name-card-title"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        setError(null);
        onSave({ name: name.trim(), email: email.trim() || undefined })
          .catch((failure: unknown) =>
            setError(failure instanceof Error ? failure.message : 'Could not save. Try again.'),
          )
          .finally(() => setSaving(false));
      }}
    >
      <p id="name-card-title" className="name-card-title">
        Let {studioName} know whose favourites these are
      </p>
      <label>
        Your name
        <input
          value={name}
          required
          maxLength={80}
          autoComplete="name"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        Email <span className="muted">(optional)</span>
        <input
          type="email"
          value={email}
          maxLength={254}
          autoComplete="email"
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <div className="name-card-actions">
        <button type="submit" disabled={saving || !name.trim()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="quiet" onClick={onSkip}>
          Skip
        </button>
      </div>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
    </form>
  );
}
