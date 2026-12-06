import type { ShareSummary, ShareVisitor } from '@shotroom/shared';
import { useCallback, useEffect, useState } from 'react';
import { SessionEndedError } from '../photos/api';
import { QUALITY_LABELS, fetchActivity, formatDay, listShares, revokeShare, shareUrl } from './api';

/** Every link the studio has made, newest first, with copy and turn off. */
export function LinksPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [shares, setShares] = useState<ShareSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((count) => count + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    listShares(controller.signal)
      .then((items) => {
        setShares(items);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(failure instanceof Error ? failure.message : 'Could not load your links.');
      });
    return () => controller.abort();
  }, [reloads, onSessionEnded]);

  return (
    <section aria-labelledby="links-heading" className="links">
      <h2 id="links-heading">Links</h2>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      {shares === null && !error && <p className="muted">Loading your links…</p>}
      {shares?.length === 0 && (
        <p className="muted">
          No links yet. In Photos, choose Select, pick the photos for a client and choose Share.
        </p>
      )}
      {shares && shares.length > 0 && (
        <ul className="link-list">
          {shares.map((share) => (
            <LinkRow key={share.id} share={share} onChanged={reload} />
          ))}
        </ul>
      )}
    </section>
  );
}

function stateText(share: ShareSummary): string {
  if (share.state === 'REVOKED') return 'Turned off';
  if (share.state === 'EXPIRED') return `Ended ${formatDay(share.expiresAt!)}`;
  return share.expiresAt ? `Open until ${formatDay(share.expiresAt)}` : 'Open, no end date';
}

function LinkRow({ share, onChanged }: { share: ShareSummary; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(false);
  const url = shareUrl(share.token);
  const active = share.state === 'ACTIVE';
  const downloads =
    share.downloads.length === 0
      ? 'View only'
      : share.downloads.map((quality) => QUALITY_LABELS[quality]).join(', ');

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage('Copied');
    } catch {
      setMessage(url);
    }
  }

  async function turnOff() {
    setBusy(true);
    try {
      await revokeShare(share.id);
      onChanged();
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'The link could not be turned off.');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <li className={active ? 'link-row' : 'link-row ended'}>
      <div className="link-main">
        <p className="link-name">{share.name}</p>
        <p className="link-meta">
          {share.photoCount === 1 ? '1 photo' : `${share.photoCount} photos`}
          {share.likeCount > 0 &&
            ` · ${share.likeCount === 1 ? '1 like' : `${share.likeCount} likes`}`}
          {share.downloadCount > 0 &&
            ` · ${share.downloadCount === 1 ? '1 download' : `${share.downloadCount} downloads`}`}{' '}
          · {stateText(share)} · {downloads}
        </p>
        {(share.likeCount > 0 || share.downloadCount > 0) && (
          <button
            className="quiet link-activity-toggle"
            aria-expanded={showActivity}
            onClick={() => setShowActivity((shown) => !shown)}
          >
            {showActivity ? 'Hide activity' : 'Who liked and downloaded'}
          </button>
        )}
        {showActivity && <Activity shareId={share.id} />}
        {message && (
          <p className="link-message" role="status">
            {message}
          </p>
        )}
      </div>
      {active && (
        <div className="link-actions">
          {confirming ? (
            <>
              <span>Clients will no longer open it.</span>
              <button className="danger" disabled={busy} onClick={() => void turnOff()}>
                Turn off
              </button>
              <button className="quiet" disabled={busy} onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </>
          ) : (
            <>
              <button onClick={() => void copy()}>Copy link</button>
              <a className="text-link" href={url} target="_blank" rel="noreferrer">
                Open
              </a>
              <button className="quiet" onClick={() => setConfirming(true)}>
                Turn off
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** Who liked and downloaded what through one link, person by person. */
function Activity({ shareId }: { shareId: string }) {
  const [visitors, setVisitors] = useState<ShareVisitor[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchActivity(shareId, controller.signal)
      .then(setVisitors)
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'Could not load the activity.');
        }
      });
    return () => controller.abort();
  }, [shareId]);

  if (error) return <p className="bad">{error}</p>;
  if (!visitors) return <p className="muted">Loading…</p>;
  return (
    <ul className="activity">
      {visitors.map((visitor, index) => (
        <li key={`${visitor.email ?? visitor.name ?? 'visitor'}-${index}`}>
          <p className="activity-who">
            {visitor.name ?? 'Someone who gave no name'}
            {visitor.email && <span className="muted"> · {visitor.email}</span>}
            <span className="muted"> · {formatDay(visitor.lastActiveAt)}</span>
          </p>
          <p className="activity-what">
            {visitor.likedPhotos.length > 0
              ? `Liked ${visitor.likedPhotos.map((photo) => photo.filename).join(', ')}`
              : 'No likes'}
            {visitor.downloads > 0 &&
              ` · ${visitor.downloads === 1 ? '1 download' : `${visitor.downloads} downloads`}`}
          </p>
        </li>
      ))}
    </ul>
  );
}
