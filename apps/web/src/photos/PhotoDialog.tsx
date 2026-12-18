import type { LibraryPhoto } from '@shotroom/shared';
import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../upload/format';
import { formatDimensions, formatTakenAt, tileMessage } from './photos';

/**
 * One photo large. What is known about the original (type, size, pixels, when it was taken, tags,
 * the SHA-256) sits behind the details button: it shows on hover or keyboard focus, and a click or
 * tap keeps it open, for touch screens. The arrow keys (or the buttons) move to the
 * previous and next photo of the grid, so a studio can check a shoot one photo after another.
 */
export function PhotoDialog({
  photos,
  index,
  onMove,
  onClose,
}: {
  photos: LibraryPhoto[];
  index: number;
  onMove: (index: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = photos[index]!;
  const hasPrevious = index > 0;
  const hasNext = index < photos.length - 1;
  const [pinned, setPinned] = useState(false);

  // showModal() traps the keyboard focus inside the dialog, closes it on Escape, and puts the focus
  // back on the tile that opened it.
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  // The next photo loads while this one is looked at, so moving on is instant.
  useEffect(() => {
    const next = photos[index + 1]?.previewUrl;
    if (next) new Image().src = next;
  }, [photos, index]);

  const facts: [string, string | null][] = [
    ['Type', photo.kind],
    ['Original size', formatBytes(photo.bytes)],
    ['Pixels', formatDimensions(photo.width, photo.height)],
    ['Taken', formatTakenAt(photo.takenAt)],
    ['Tags', photo.tags.join(', ') || null],
  ];
  const message = photo.problem ?? tileMessage(photo);

  return (
    <dialog
      ref={dialog}
      className="photo-dialog"
      aria-labelledby="photo-dialog-title"
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' && hasPrevious) onMove(index - 1);
        if (event.key === 'ArrowRight' && hasNext) onMove(index + 1);
      }}
      onClick={(event) => {
        // A click on the dark area around the dialog (not on its content) closes it.
        if (event.target === dialog.current) dialog.current?.close();
      }}
    >
      <div className="photo-dialog-head">
        <h3 id="photo-dialog-title">{photo.originalFilename}</h3>
        <span className="photo-dialog-count">
          {index + 1} / {photos.length}
        </span>
        <div className="photo-info" data-open={pinned || undefined}>
          <button
            type="button"
            className="photo-info-button"
            aria-label="Photo details"
            aria-expanded={pinned}
            aria-controls="photo-details"
            onClick={() => setPinned((open) => !open)}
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
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5M12 8h.01" />
            </svg>
          </button>
          <dl id="photo-details" className="facts photo-details" aria-label="Photo details">
            {facts.map(([label, value]) =>
              value ? (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ) : null,
            )}
            {photo.sha256 && (
              <div>
                <dt>SHA-256 of the original</dt>
                <dd>
                  <code>{photo.sha256}</code>
                </dd>
              </div>
            )}
          </dl>
        </div>
        <form method="dialog">
          <button type="submit" className="quiet">
            Close
          </button>
        </form>
      </div>
      <div className="photo-dialog-stage">
        <button
          type="button"
          className="quiet step"
          disabled={!hasPrevious}
          onClick={() => onMove(index - 1)}
          aria-label="Previous photo"
        >
          ‹
        </button>
        {photo.previewUrl ? (
          <img className="photo-dialog-image" src={photo.previewUrl} alt={photo.originalFilename} />
        ) : (
          <p className="photo-dialog-missing">{message ?? 'No preview'}</p>
        )}
        <button
          type="button"
          className="quiet step"
          disabled={!hasNext}
          onClick={() => onMove(index + 1)}
          aria-label="Next photo"
        >
          ›
        </button>
      </div>
      {message && photo.previewUrl && <p className="photo-dialog-problem">{message}</p>}
      {photo.duplicateOf && (
        <p className="photo-dialog-note">
          This is the same file as {photo.duplicateOf.originalFilename}, uploaded earlier. Delete
          one of them if you do not need both.
        </p>
      )}
    </dialog>
  );
}
