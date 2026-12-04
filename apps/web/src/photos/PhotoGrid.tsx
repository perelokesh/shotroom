import type { ImageSummary } from '@shotroom/shared';
import { useState } from 'react';
import { formatBytes } from '../upload/format';
import { PhotoDialog } from './PhotoDialog';
import { tileMessage } from './photos';

/** Every uploaded photo as a thumbnail. A photo with a preview opens large when it is chosen. */
export function PhotoGrid({ photos }: { photos: ImageSummary[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = photos.find((photo) => photo.id === openId) ?? null;

  return (
    <>
      <ul className="grid">
        {photos.map((photo) => {
          const message = tileMessage(photo);
          const picture = photo.thumbnailUrl ? (
            <img src={photo.thumbnailUrl} alt={photo.originalFilename} loading="lazy" />
          ) : (
            <span className="tile-message">{message}</span>
          );
          return (
            <li key={photo.id} className="tile">
              {photo.previewState === 'READY' ? (
                <button
                  type="button"
                  className="tile-picture"
                  onClick={() => setOpenId(photo.id)}
                  aria-label={`Open ${photo.originalFilename}`}
                >
                  {picture}
                </button>
              ) : (
                <div className="tile-picture">{picture}</div>
              )}
              <p className="tile-name">{photo.originalFilename}</p>
              <p className="tile-meta">
                {photo.kind} · {formatBytes(photo.bytes)}
              </p>
              {photo.problem && <p className="tile-problem">{photo.problem}</p>}
            </li>
          );
        })}
      </ul>
      {open && <PhotoDialog photo={open} onClose={() => setOpenId(null)} />}
    </>
  );
}
