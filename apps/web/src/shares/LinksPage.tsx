import {
  DOWNLOAD_QUALITIES,
  type DownloadQuality,
  type ShareSummary,
  type ShareVisitor,
} from '@shotroom/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { onePage } from '../api/cursorList';
import { useCursorList } from '../api/useCursorList';
import {
  EXPIRY_CHOICES,
  QUALITY_LABELS,
  expiryDays,
  fetchActivity,
  formatDay,
  listShares,
  revokeShare,
  shareUrl,
  updateShare,
} from './api';

/**
 * All galleries: every link the studio has made, newest first, with copy, change and turn off. A
 * project's own links, with the same actions, are on its Gallery tab.
 */
export function LinksPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const {
    items: shares,
    error,
    refresh: reload,
  } = useCursorList<ShareSummary>({
    key: 'links',
    // The API sends every link in one answer.
    load: async (_cursor, signal) => onePage(await listShares(signal)),
    idOf: (share) => share.id,
    onSessionEnded,
    fallback: 'Could not load your links.',
  });

  return (
    <section aria-labelledby="links-heading" className="crm links">
      <header className="crm-header">
        <div>
          <h1 id="links-heading">All galleries</h1>
          <p>Every gallery link you have sent, across your projects.</p>
        </div>
      </header>
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {shares === null && !error && <p className="crm-k">Loading your galleries…</p>}
      {shares?.length === 0 && (
        <p className="crm-k">
          No galleries yet. Open a project and choose Share gallery once its photos are in.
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

/** One gallery link with copy, change, turn off and who looked. Used here and on a project's Gallery tab. */
export function LinkRow({ share, onChanged }: { share: ShareSummary; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(false);
  const [editing, setEditing] = useState(false);
  const url = shareUrl(share.token);
  const active = share.state === 'ACTIVE';
  // An ended link can be given a new end date; a turned-off one stays off.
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
        <p className="link-meta">{share.project.name}</p>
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
        {editing && (
          <LinkSettings
            share={share}
            onDone={(changed) => {
              setEditing(false);
              if (changed) {
                setMessage('Saved');
                onChanged();
              }
            }}
          />
        )}
        {message && (
          <p className="link-message" role="status">
            {message}
          </p>
        )}
      </div>
      {share.state === 'EXPIRED' && !editing && (
        <div className="link-actions">
          <button className="quiet" onClick={() => setEditing(true)}>
            Open again
          </button>
        </div>
      )}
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
              <button className="quiet" disabled={editing} onClick={() => setEditing(true)}>
                Change
              </button>
              <button className="quiet" onClick={() => setConfirming(true)}>
                Turn off
              </button>
              {/* Last: the gallery as the client sees it, in a new tab. */}
              <a
                className="link-open"
                href={url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${share.name} as the client sees it`}
                title="Open as the client sees it"
              >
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
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </a>
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** How long one link works and what its clients may download, changed in place. */
function LinkSettings({
  share,
  onDone,
}: {
  share: ShareSummary;
  onDone: (changed: boolean) => void;
}) {
  // An ended link has no sensible "keep the date": the studio picks a new one, starting today.
  const [expiry, setExpiry] = useState(share.state === 'EXPIRED' ? '30' : 'keep');
  const [downloads, setDownloads] = useState<Set<DownloadQuality>>(new Set(share.downloads));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(quality: DownloadQuality) {
    setDownloads((current) => {
      const next = new Set(current);
      if (!next.delete(quality)) next.add(quality);
      return next;
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await updateShare(share.id, {
        projectId: share.project.id,
        ...(expiry === 'keep' ? {} : { expiresInDays: expiryDays(expiry) }),
        downloads: DOWNLOAD_QUALITIES.filter((quality) => downloads.has(quality)),
      });
      onDone(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The link could not be changed.');
      setBusy(false);
    }
  }

  return (
    <form
      className="link-settings"
      aria-label={`Change ${share.name}`}
      onSubmit={(e) => void save(e)}
    >
      <label className="field">
        Link works for
        <select value={expiry} onChange={(event) => setExpiry(event.target.value)}>
          {share.state !== 'EXPIRED' && (
            <option value="keep">
              {share.expiresAt ? `Keep: until ${formatDay(share.expiresAt)}` : 'Keep: no end date'}
            </option>
          )}
          {EXPIRY_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.value === 'never' ? choice.label : `${choice.label} from today`}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="field">
        <legend>Client can download</legend>
        {DOWNLOAD_QUALITIES.map((quality) => (
          <label key={quality} className="check">
            <input
              type="checkbox"
              checked={downloads.has(quality)}
              onChange={() => toggle(quality)}
            />
            {QUALITY_LABELS[quality]}
          </label>
        ))}
        {downloads.size === 0 && <span className="hint">Your client can only look.</span>}
      </fieldset>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="quiet" disabled={busy} onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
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
