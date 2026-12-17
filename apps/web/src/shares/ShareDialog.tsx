import {
  DOWNLOAD_QUALITIES,
  SHARE_DEFAULT_EXPIRY_DAYS,
  type DownloadQuality,
  type ShareSummary,
} from '@shotroom/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  EXPIRY_CHOICES,
  QUALITY_LABELS,
  createShare,
  expiryDays,
  formatDay,
  shareUrl,
} from './api';

/**
 * Makes a link for chosen photos of one project, then shows the address to copy. A link belongs to
 * its project: the server refuses a photo of another one.
 */
export function ShareDialog({
  project,
  imageIds,
  onClose,
}: {
  project: { id: string; name: string };
  /** Photos of `project` only. */
  imageIds: readonly string[];
  onClose: (created: ShareSummary | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState(String(SHARE_DEFAULT_EXPIRY_DAYS));
  const [downloads, setDownloads] = useState<Set<DownloadQuality>>(new Set(DOWNLOAD_QUALITIES));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<ShareSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const photos = imageIds.length === 1 ? '1 photo' : `${imageIds.length} photos`;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  function toggle(quality: DownloadQuality) {
    setDownloads((current) => {
      const next = new Set(current);
      if (!next.delete(quality)) next.add(quality);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setCreated(
        await createShare({
          projectId: project.id,
          name: name.trim(),
          imageIds: [...imageIds],
          expiresInDays: expiryDays(expiry),
          downloads: DOWNLOAD_QUALITIES.filter((quality) => downloads.has(quality)),
        }),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The link could not be made.');
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError('Copying is blocked in this browser. Select the address and copy it.');
    }
  }

  const url = created ? shareUrl(created.token) : null;

  return (
    <dialog
      ref={dialog}
      className="share-dialog"
      aria-labelledby="share-dialog-title"
      onClose={() => onClose(created)}
    >
      {!created || !url ? (
        <form onSubmit={(event) => void submit(event)}>
          <h3 id="share-dialog-title">Share {photos}</h3>
          <p className="muted">From {project.name}</p>
          <label className="field">
            Gallery name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              placeholder="Priya & Arjun, wedding"
              required
              autoFocus
            />
            <span className="hint">Your client sees this as the title.</span>
          </label>
          <label className="field">
            Link works for
            <select value={expiry} onChange={(event) => setExpiry(event.target.value)}>
              {EXPIRY_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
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
              {busy ? 'Making the link…' : 'Make link'}
            </button>
            <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div>
          <h3 id="share-dialog-title">Link ready</h3>
          <p className="muted">
            Anyone with this address can see{' '}
            {created.photoCount === 1 ? 'the photo' : `these ${created.photoCount} photos`}
            {created.expiresAt ? ` until ${formatDay(created.expiresAt)}` : ''}.
          </p>
          <div className="copy-row">
            <input
              readOnly
              value={url}
              aria-label="Gallery address"
              onFocus={(event) => event.target.select()}
            />
            <button onClick={() => void copy(url)}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          {error && (
            <p role="alert" className="bad">
              {error}
            </p>
          )}
          <div className="actions">
            <a className="text-link" href={url} target="_blank" rel="noreferrer">
              Open as your client sees it
            </a>
            <button className="quiet" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
