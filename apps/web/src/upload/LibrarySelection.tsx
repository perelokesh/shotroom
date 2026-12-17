import type { LibraryView, Project } from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { SessionEndedError, errorMessage } from '../api/http';
import { changeTag, deletePhotos, movePhotos, restorePhotos } from '../photos/api';
import { SelectionBar } from '../photos/SelectionBar';
import { ShareDialog } from '../shares/ShareDialog';
import { MoveDialog } from './ProjectDialogs';
import type { Library } from './useLibrary';
import type { ProjectRef } from './useUploadQueue';

/** How long "Undo" stays after a delete. */
const UNDO_FOR_MS = 8000;

interface Notice {
  text: string;
  /** Photos an Undo brings back. */
  undo?: string[];
}

const photosWord = (count: number) => (count === 1 ? '1 photo' : `${count} photos`);

/**
 * Selecting photos and what can be done with them: delete (with Undo), restore, tag, move and share.
 * Every change loads the library again once it is done.
 */
export function useLibrarySelection({
  library,
  onSessionEnded,
  forgetUploads,
}: {
  library: Library;
  onSessionEnded: () => void;
  /** Finished uploads of deleted photos would otherwise come back as tiles. */
  forgetUploads: (imageIds: ReadonlySet<string>) => void;
}) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);

  // Undo lasts a few seconds.
  useEffect(() => {
    if (!notice?.undo) return;
    const timer = setTimeout(
      () => setNotice((current) => (current === notice ? { text: current.text } : current)),
      UNDO_FOR_MS,
    );
    return () => clearTimeout(timer);
  }, [notice]);

  const stop = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const without = (ids: ReadonlySet<string> | readonly string[]) => {
    const gone = new Set(ids);
    library.setPhotos((photos) => photos.filter((photo) => !gone.has(photo.id)));
  };

  /** Runs a change; a failure becomes the notice, and the library loads again either way. */
  async function change(work: () => Promise<Notice | null>, fallback: string) {
    try {
      const done = await work();
      if (done) setNotice(done);
      stop();
    } catch (error) {
      if (error instanceof SessionEndedError) return onSessionEnded();
      setNotice({ text: errorMessage(error, fallback) });
    } finally {
      library.refresh();
    }
  }

  return {
    selecting,
    selected,
    notice,
    setNotice,
    start: () => {
      setNotice(null);
      setSelecting(true);
    },
    stop,
    clear: () => setSelected(new Set()),
    toggle: (imageId: string) =>
      setSelected((current) => {
        const next = new Set(current);
        if (!next.delete(imageId)) next.add(imageId);
        return next;
      }),
    /** Select all means all of this filter, so the pages not loaded yet are loaded first. */
    selectAll: async () => {
      const all = await library.loadAll();
      if (all) setSelected(new Set(all.map((photo) => photo.id)));
    },
    remove: () =>
      change(async () => {
        const ids = [...selected];
        const deleted = await deletePhotos(ids);
        forgetUploads(selected);
        without(selected);
        return { text: deleted === 1 ? '1 photo deleted' : `${deleted} photos deleted`, undo: ids };
      }, 'The photos could not be deleted.'),
    restore: (ids: string[], afterUndo: boolean) =>
      change(async () => {
        const restored = await restorePhotos(ids);
        if (!afterUndo) without(ids);
        return { text: restored === 1 ? '1 photo restored' : `${restored} photos restored` };
      }, 'The photos could not be restored.'),
    tag: (action: 'tag' | 'untag', name: string) =>
      change(async () => {
        const photos = photosWord(await changeTag(action, [...selected], name));
        return {
          text: action === 'tag' ? `Tagged ${photos} “${name}”` : `Took “${name}” off ${photos}`,
        };
      }, 'The tag could not be saved.'),
    /** Moves the selection. Resolves with how many moved; the dialog shows a refusal. */
    move: async (target: ProjectRef) => {
      try {
        return await movePhotos([...selected], target.id);
      } catch (error) {
        if (error instanceof SessionEndedError) onSessionEnded();
        throw error;
      }
    },
    /** After a move: on a project (or with the filter set), the photos leave this view. */
    moved: (count: number, target: ProjectRef, leaveView: boolean) => {
      setNotice({ text: `Moved ${photosWord(count)} to ${target.name}` });
      if (leaveView) without(selected);
      stop();
      library.refresh();
    },
  };
}

export type Selection = ReturnType<typeof useLibrarySelection>;

/** The bar while selecting, its dialogs, and the notice line with Undo. */
export function LibrarySelection({
  selection,
  view,
  tag,
  tags,
  selectableCount,
  projects,
  projectId,
  sharingProject,
}: {
  selection: Selection;
  view: LibraryView;
  tag: string | null;
  tags: readonly { name: string }[];
  selectableCount: number;
  projects: readonly Project[] | null;
  projectId: string | null;
  /** A link belongs to one project: Share is offered on a project, or with the filter set. */
  sharingProject: ProjectRef | null;
}) {
  const [sharing, setSharing] = useState(false);
  const [moving, setMoving] = useState(false);
  const { selected, notice } = selection;
  return (
    <>
      {selection.selecting && (
        <SelectionBar
          count={selected.size}
          selectableCount={selectableCount}
          restoring={view === 'deleted'}
          onSelectAll={() => void selection.selectAll()}
          onClear={selection.clear}
          onDelete={selection.remove}
          onRestore={() => selection.restore([...selected], false)}
          onShare={sharingProject ? () => setSharing(true) : undefined}
          onMove={() => setMoving(true)}
          onDone={selection.stop}
          tags={tags.map((known) => known.name)}
          activeTag={tag}
          onTag={selection.tag}
        />
      )}
      {sharing && sharingProject && (
        <ShareDialog
          project={sharingProject}
          // Only photos that are ready can be shared; the server leaves out the rest.
          imageIds={[...selected]}
          onClose={(created) => {
            setSharing(false);
            if (!created) return;
            selection.setNotice({ text: 'Link made. All your links are under Links' });
            selection.stop();
          }}
        />
      )}
      {moving && (
        <MoveDialog
          count={selected.size}
          projects={projects}
          currentProjectId={projectId}
          onMove={selection.move}
          onClose={(moved) => {
            setMoving(false);
            if (moved) selection.moved(moved.count, moved.project, projectId !== null);
          }}
        />
      )}
      <p className="notice" role="status">
        {notice?.text}
        {notice?.undo && (
          <button className="quiet" onClick={() => void selection.restore(notice.undo!, true)}>
            Undo
          </button>
        )}
      </p>
    </>
  );
}
