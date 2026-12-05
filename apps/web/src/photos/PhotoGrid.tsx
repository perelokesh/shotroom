import { useState } from 'react';
import { formatBytes } from '../upload/format';
import { PhotoDialog } from './PhotoDialog';
import { isSelectable, tileMessage, uploadMessage, type LocalUpload, type Tile } from './photos';

/**
 * Every photo as a thumbnail, with this page's uploads first. A photo opens large when it is chosen;
 * while selecting, choosing a photo selects it instead.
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
  const openTile = tiles.find((tile) => tile.type === 'photo' && tile.photo.id === openId);
  const open = openTile?.type === 'photo' ? openTile.photo : null;

  return (
    <>
      <ul className="grid">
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
      {open && !selecting && <PhotoDialog photo={open} onClose={() => setOpenId(null)} />}
    </>
  );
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
  const picture = photo.thumbnailUrl ? (
    <img src={photo.thumbnailUrl} alt={photo.originalFilename} loading="lazy" />
  ) : (
    <span className="tile-message">{tileMessage(photo)}</span>
  );
  const canSelect = selecting && isSelectable(tile);

  return (
    <li className={selected ? 'tile selected' : 'tile'}>
      {canSelect ? (
        <button
          type="button"
          className="tile-picture"
          aria-pressed={selected}
          aria-label={`Select ${photo.originalFilename}`}
          onClick={onToggle}
        >
          {picture}
          <span className="tile-check" aria-hidden="true">
            {selected ? '✓' : ''}
          </span>
        </button>
      ) : !selecting && photo.previewState === 'READY' ? (
        <button
          type="button"
          className="tile-picture"
          onClick={onOpen}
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
  return (
    <li className={`tile upload-tile ${upload.status}`}>
      <div className="tile-picture">
        <span className="tile-message">{uploadMessage(upload)}</span>
        {(upload.status === 'uploading' || upload.status === 'waiting') && (
          <progress
            className="tile-progress"
            max={upload.bytes}
            value={upload.loaded}
            aria-label={`Uploading ${upload.name}`}
          />
        )}
      </div>
      <p className="tile-name">{upload.name}</p>
      <p className="tile-meta">
        {upload.kind ?? 'File'} · {formatBytes(upload.bytes)}
      </p>
      {upload.status !== 'done' && (
        <p className="tile-actions">
          {failed && <button onClick={() => onRetry(upload)}>Retry</button>}
          <button className="quiet" onClick={() => onRemove(upload)}>
            {failed ? 'Remove' : 'Cancel'}
          </button>
        </p>
      )}
    </li>
  );
}
