import type { ImageSummary } from '@shotroom/shared';
import { useEffect, useRef } from 'react';
import { formatBytes } from '../upload/format';
import { formatDimensions, formatTakenAt } from './photos';

/** The large preview of one photo, with what is known about the original. */
export function PhotoDialog({ photo, onClose }: { photo: ImageSummary; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  // showModal() traps the keyboard focus inside the dialog, closes it on Escape, and puts the focus
  // back on the tile that opened it.
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const facts: [string, string | null][] = [
    ['Type', photo.kind === 'RAW' ? 'RAW' : 'JPEG'],
    ['Original size', formatBytes(photo.bytes)],
    ['Pixels', formatDimensions(photo.width, photo.height)],
    ['Taken', formatTakenAt(photo.takenAt)],
  ];

  return (
    <dialog
      ref={dialog}
      className="photo-dialog"
      aria-labelledby="photo-dialog-title"
      onClose={onClose}
      onClick={(event) => {
        // A click on the dark area around the dialog (not on its content) closes it.
        if (event.target === dialog.current) dialog.current?.close();
      }}
    >
      <h3 id="photo-dialog-title">{photo.originalFilename}</h3>
      {photo.previewUrl && (
        <img className="photo-dialog-image" src={photo.previewUrl} alt={photo.originalFilename} />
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
      <form method="dialog">
        <button type="submit">Close</button>
      </form>
    </dialog>
  );
}
