import type { LibraryPhoto, LibraryView } from '@shotroom/shared';
import type { RefObject } from 'react';
import { PhotoGrid } from '../photos/PhotoGrid';
import { mergeTiles, type LocalUpload, type Tile } from '../photos/photos';
import type { Selection } from './LibrarySelection';

/**
 * What the grid shows: this page's uploads (in All and In progress, and on a project only the
 * uploads into it) followed by the library. A finished upload stays as its tile until the library
 * has the photo, which it has once the batch ends and the library loads again.
 */
export function libraryTiles(
  uploads: readonly LocalUpload[],
  photos: readonly LibraryPhoto[] | null,
  filter: {
    view: LibraryView;
    tag: string | null;
    projectId: string | null;
    eventId?: string | null;
  },
): Tile[] {
  const withUploads = !filter.tag && (filter.view === 'all' || filter.view === 'processing');
  const mine = withUploads
    ? uploads.filter(
        (upload) =>
          (!filter.projectId || upload.project.id === filter.projectId) &&
          (!filter.eventId || upload.event?.id === filter.eventId),
      )
    : [];
  return mergeTiles(mine, photos ?? []);
}

export function LibraryGrid({
  tiles,
  loaded,
  empty,
  view,
  projectName,
  selection,
  onRetry,
  onRemove,
  sentinel,
  loadingMore,
}: {
  tiles: Tile[];
  /** The first page has arrived. */
  loaded: boolean;
  /** The studio has no photos at all: the drop zone speaks instead. */
  empty: boolean;
  view: LibraryView;
  /** The project the page is filtered by, if any. */
  projectName: string | null;
  selection: Pick<Selection, 'selecting' | 'selected' | 'toggle'>;
  onRetry: (upload: LocalUpload) => void;
  onRemove: (upload: LocalUpload) => void;
  /** The next page loads as this comes into view. */
  sentinel: RefObject<HTMLDivElement | null>;
  loadingMore: boolean;
}) {
  return (
    <>
      {loaded && tiles.length === 0 && !empty && (
        <p className="muted">
          {view === 'deleted'
            ? 'Nothing deleted lately'
            : projectName
              ? `No photos of ${projectName} here`
              : 'No photos here'}
        </p>
      )}
      {tiles.length > 0 && (
        <PhotoGrid
          tiles={tiles}
          selecting={selection.selecting}
          selected={selection.selected}
          onToggle={selection.toggle}
          onRetry={onRetry}
          onRemove={onRemove}
        />
      )}
      <div ref={sentinel} />
      {loadingMore && <p className="muted">Loading more photos…</p>}
    </>
  );
}
