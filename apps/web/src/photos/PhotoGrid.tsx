import type { LibraryPhoto } from '@shotroom/shared';
import { useState } from 'react';
import { PhotoDialog } from './PhotoDialog';
import { isSelectable, tileGroup, uploadMessage, type LocalUpload, type Tile } from './photos';

/**
 * Every photo as a square picture, with this page's uploads first. Names show on hover or focus,
 * and a small mark in the corner says when a photo is on its way or needs attention; the details
 * are in the photo view. A photo opens large when it is chosen; while selecting, choosing a photo
 * selects it instead.
 */
export function PhotoGrid({
  tiles,
  selecting,
  selected,
  onToggle,
  onRetry,
  onRemove,
}: {
  tiles: Tile[];
  selecting: boolean;
  selected: ReadonlySet<string>;
  onToggle: (imageId: string) => void;
  onRetry: (upload: LocalUpload) => void;
  onRemove: (upload: LocalUpload) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  // The photo view moves through every photo of the grid, in its order.
  const photos = tiles.flatMap((tile) => (tile.type === 'photo' ? [tile.photo] : []));
  const openIndex = photos.findIndex((photo) => photo.id === openId);

  return (
    <>
      <ul className="lib-grid">
        {tiles.map((tile) =>
          tile.type === 'upload' ? (
            <UploadTile key={tile.key} upload={tile.upload} onRetry={onRetry} onRemove={onRemove} />
          ) : (
            <PhotoTile
              key={tile.key}
              tile={tile}
              selecting={selecting}
              selected={selected.has(tile.photo.id)}
              onOpen={() => setOpenId(tile.photo.id)}
              onToggle={() => onToggle(tile.photo.id)}
            />
          ),
        )}
      </ul>
      {openIndex >= 0 && !selecting && (
        <PhotoDialog
          photos={photos}
          index={openIndex}
          onMove={(index) => setOpenId(photos[index]?.id ?? null)}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  );
}

/** The corner mark: nothing for a ready photo. */
function StatusMark({ photo }: { photo: LibraryPhoto }) {
  const group = tileGroup({ type: 'photo', key: photo.id, photo });
  if (photo.deletedAt) return null;
  if (group === 'processing') {
    return (
      <span className="lib-mark busy" title="Preparing">
        <span className="visually-hidden">Preparing</span>
      </span>
    );
  }
  if (photo.duplicateOf && group === 'ready' && !photo.problem) {
    return (
      <span className="lib-mark same" title={`Same file as ${photo.duplicateOf.originalFilename}`}>
        =<span className="visually-hidden">Uploaded twice</span>
      </span>
    );
  }
  if (group === 'attention' || photo.problem) {
    return (
      <span className="lib-mark warn" title={photo.problem ?? 'Needs attention'}>
        !<span className="visually-hidden">Needs attention</span>
      </span>
    );
  }
  return null;
}

function PhotoTile({
  tile,
  selecting,
  selected,
  onOpen,
  onToggle,
}: {
  tile: Extract<Tile, { type: 'photo' }>;
  selecting: boolean;
  selected: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const { photo } = tile;
  const canSelect = selecting && isSelectable(tile);
  const content = (
    <>
      {photo.thumbnailUrl ? (
        <img src={photo.thumbnailUrl} alt="" loading="lazy" decoding="async" />
      ) : (
        <span className="lib-empty" aria-hidden="true">
          {photo.kind}
        </span>
      )}
      <span className="lib-name">{photo.originalFilename}</span>
      <StatusMark photo={photo} />
      {canSelect && (
        <span className="lib-check" aria-hidden="true">
          {selected && (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          )}
        </span>
      )}
    </>
  );

  return (
    <li className={selected ? 'lib-tile selected' : 'lib-tile'}>
      {canSelect ? (
        <button
          type="button"
          className="lib-picture"
          aria-pressed={selected}
          aria-label={`Select ${photo.originalFilename}`}
          onClick={onToggle}
        >
          {content}
        </button>
      ) : (
        <button
          type="button"
          className="lib-picture"
          onClick={onOpen}
          aria-label={`Open ${photo.originalFilename}`}
        >
          {content}
        </button>
      )}
    </li>
  );
}

function UploadTile({
  upload,
  onRetry,
  onRemove,
}: {
  upload: LocalUpload;
  onRetry: (upload: LocalUpload) => void;
  onRemove: (upload: LocalUpload) => void;
}) {
  const failed = upload.status === 'failed';
  const sending = upload.status === 'uploading' || upload.status === 'waiting';
  return (
    <li className={`lib-tile lib-upload ${upload.status}`}>
      <div className="lib-picture" title={upload.name}>
        <span className="lib-upload-text">{uploadMessage(upload)}</span>
        {sending && (
          <progress
            max={upload.bytes}
            value={upload.loaded}
            aria-label={`Uploading ${upload.name}`}
          />
        )}
        <span className="lib-name">{upload.name}</span>
        {upload.status !== 'done' && (
          <span className="lib-upload-actions">
            {failed && <button onClick={() => onRetry(upload)}>Retry</button>}
            <button className="quiet" onClick={() => onRemove(upload)}>
              {failed ? 'Remove' : 'Cancel'}
            </button>
          </span>
        )}
      </div>
    </li>
  );
}
