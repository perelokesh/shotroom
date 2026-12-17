import { UPLOAD_EXTENSIONS, UPLOAD_MAX_FILE_BYTES } from '@shotroom/shared';
import { useState, type ChangeEvent, type ReactNode } from 'react';
import { formatBytes } from './format';

/** The file picker offers RAW and JPEG only (ADR 0019). */
export const ACCEPT = UPLOAD_EXTENSIONS.map((extension) => `.${extension}`).join(',');

function pick(onFiles: (files: File[]) => void) {
  return (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) onFiles(Array.from(event.target.files));
    event.target.value = ''; // allows picking the same file again
  };
}

export function AddPhotosButton({ onFiles }: { onFiles: (files: File[]) => void }) {
  return (
    <label className="add-photos">
      <input type="file" multiple accept={ACCEPT} onChange={pick(onFiles)} />
      Add photos
    </label>
  );
}

/**
 * The library section, which takes dropped files anywhere. With no photos yet, a large area invites
 * the first upload; once there are photos, the outline shows only while a file is dragged over.
 */
export function UploadDropZone({
  empty,
  scopeName,
  onFiles,
  head,
  children,
}: {
  empty: boolean;
  /** The project this page shows, if any. */
  scopeName: string | null;
  onFiles: (files: File[]) => void;
  /** Shown above the invitation: the heading, actions and messages. */
  head: ReactNode;
  children: ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <section
      aria-labelledby="library-heading"
      className={dragging ? 'library dragging' : 'library'}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        onFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {head}
      {empty && (
        <label className={dragging ? 'dropzone dragging' : 'dropzone'}>
          <input type="file" multiple accept={ACCEPT} onChange={pick(onFiles)} />
          <span className="dropzone-title">
            {scopeName
              ? `No photos in ${scopeName} yet. Choose photos or drop them here`
              : 'No photos yet. Choose photos or drop them here'}
          </span>
          <span className="dropzone-hint">
            RAW and JPEG files, up to {formatBytes(UPLOAD_MAX_FILE_BYTES)} each
          </span>
        </label>
      )}
      {dragging && !empty && (
        <p className="drop-overlay" aria-hidden="true">
          Drop to upload
        </p>
      )}
      {children}
    </section>
  );
}
