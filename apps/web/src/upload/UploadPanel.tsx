import type { LibraryView } from '@shotroom/shared';
import { useState } from 'react';
import { deletePhotos } from '../photos/api';
import { isSelectable } from '../photos/photos';
import { LibraryFilters, LibraryHead, useProjectChoices } from './LibraryFilters';
import { LibraryGrid, libraryTiles } from './LibraryGrid';
import { LibrarySelection, useLibrarySelection } from './LibrarySelection';
import { rememberUploadProject } from './projectChoice';
import { createResumeStore } from './resumeStore';
import { AddPhotosButton, UploadDropZone } from './UploadDropZone';
import { cancelUpload, createUpload, sendFile } from './uploadFile';
import { UploadQueue } from './UploadQueue';
import { useLibrary } from './useLibrary';
import { useUploadQueue, type ProjectRef, type UploadCalls } from './useUploadQueue';

const resume = createResumeStore();
const realUploads: UploadCalls = { createUpload, sendFile, cancelUpload, deletePhotos, resume };

/**
 * The studio's photos and adding more: All photos (with a project filter), or with `project` that
 * project's Photos tab. Uploads show as tiles; the library loads again once a batch is over.
 */
export function UploadPanel({
  onSessionEnded,
  project: scope = null,
  uploads = realUploads,
}: {
  onSessionEnded: () => void;
  /** Show and add the photos of this project only. */
  project?: ProjectRef | null;
  /** Replaceable in tests. */
  uploads?: UploadCalls;
}) {
  const [view, setView] = useState<LibraryView>('all');
  const [tag, setTag] = useState<string | null>(null);
  const [filterProject, setFilterProject] = useState<string | null>(null);
  const projects = useProjectChoices(onSessionEnded);
  const projectId = scope?.id ?? filterProject;
  const library = useLibrary({ view, tag, projectId }, onSessionEnded);
  const queue = useUploadQueue({
    ...uploads,
    rememberProject: rememberUploadProject,
    onBatchEnd: library.refresh,
    onRemoved: library.refresh,
    onSessionEnded,
  });
  const selection = useLibrarySelection({
    library,
    onSessionEnded,
    forgetUploads: queue.queue.forgetPhotos,
  });

  const { counts, photos, tags } = library;
  const tiles = libraryTiles(queue.uploads, photos, { view, tag, projectId });
  const selectable = tiles.filter(isSelectable).length;
  const tagged = tags.find((known) => known.name === tag)?.count ?? 0;
  const empty = photos !== null && tiles.length === 0 && view === 'all' && !tag && counts.all === 0;
  const nameOf = (id: string) => projects?.find((known) => known.id === id)?.name ?? scope?.name;
  const projectName = projectId ? (nameOf(projectId) ?? 'this project') : null;
  const sharingProject =
    scope ?? (filterProject ? { id: filterProject, name: projectName! } : null);
  const addFiles = (files: File[]) => queue.queue.offer(files);
  const choose = (nextView: LibraryView, nextTag: string | null, nextProject = filterProject) => {
    if (nextView === view && nextTag === tag && nextProject === filterProject) return;
    selection.stop();
    setView(nextView);
    setTag(nextTag);
    setFilterProject(nextProject);
  };

  const head = (
    <LibraryHead
      title={scope ? 'Photos' : 'All photos'}
      showActions={!empty || filterProject !== null}
      filter={
        scope
          ? null
          : { projects, value: filterProject, onChange: (next) => choose(view, tag, next) }
      }
      canSelect={selection.selecting ? null : selectable > 0}
      onSelect={selection.start}
      addButton={<AddPhotosButton onFiles={addFiles} />}
      error={library.error}
      loading={photos === null}
    />
  );

  return (
    <UploadDropZone empty={empty} scopeName={scope?.name ?? null} onFiles={addFiles} head={head}>
      {!empty && (
        <LibraryFilters view={view} tag={tag} counts={counts} tags={tags} onChoose={choose} />
      )}
      <LibrarySelection
        selection={selection}
        view={view}
        tag={tag}
        tags={tags}
        selectableCount={Math.max(selectable, tag ? tagged : counts[view])}
        projects={projects}
        projectId={projectId}
        sharingProject={sharingProject}
      />
      <LibraryGrid
        tiles={tiles}
        loaded={photos !== null}
        empty={empty}
        view={view}
        projectName={projectName}
        selection={selection}
        onRetry={(upload) => queue.queue.retry(upload.id)}
        onRemove={(upload) => queue.queue.remove(upload.id)}
        sentinel={library.sentinel}
        loadingMore={library.loadingMore}
      />
      <UploadQueue state={queue} projects={projects} pageProjectId={projectId} />
    </UploadDropZone>
  );
}
