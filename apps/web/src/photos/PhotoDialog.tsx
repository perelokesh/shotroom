import type { LibraryPhoto } from '@shotroom/shared';
import { DOWNLOAD_QUALITIES } from '@shotroom/shared';
import { useEffect, useMemo, useRef } from 'react';
import { DownloadButtons } from '../shares/DownloadButtons';
import { studioDownload } from '../shares/api';
import { formatBytes } from '../upload/format';
import { formatDimensions, formatTakenAt, tileMessage } from './photos';

/**
 * One photo large, with what is known about the original. The arrow keys (or the buttons) move to the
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
  const ask = useMemo(() => studioDownload(photo.id), [photo.id]);
  const hasPrevious = index > 0;
  const hasNext = index < photos.length - 1;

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
      <dl className="facts">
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
      {photo.status === 'UPLOADED' && !photo.deletedAt && (
        <DownloadButtons ask={ask} qualities={DOWNLOAD_QUALITIES} />
      )}
    </dialog>
  );
}
