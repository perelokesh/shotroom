import type { Project } from '@shotroom/shared';
import { UploadDialog } from './ProjectDialogs';
import { UploadSummary } from './UploadSummary';
import type { useUploadQueue } from './useUploadQueue';

/**
 * The upload queue on screen: the dialog that asks which project picked files go into, and one line
 * at the bottom for the whole batch.
 */
export function UploadQueue({
  state,
  projects,
  pageProjectId,
  pageEvent = null,
}: {
  state: ReturnType<typeof useUploadQueue>;
  projects: readonly Project[] | null;
  pageProjectId: string | null;
  /** On an event's page: its files go under this event. */
  pageEvent?: { id: string; name: string } | null;
}) {
  const { queue, uploads, pending, skipped, totals } = state;
  // The batch line names where the files go. Finished uploads of an earlier batch do not count.
  const batchProjects = [
    ...new Set(
      uploads
        .filter((upload) => totals.active > 0 || upload.status !== 'done')
        .map((upload) => upload.project.name),
    ),
  ];
  return (
    <>
      {pending && (
        <UploadDialog
          fileCount={pending.length}
          projects={projects}
          pageProjectId={pageProjectId}
          pageEvent={pageEvent}
          onStart={(target) => queue.start(target)}
          onCancel={() => queue.cancelPending()}
        />
      )}
      <UploadSummary
        totals={totals}
        projects={batchProjects}
        skipped={skipped}
        onRetryFailed={() => queue.retryFailed()}
        onRemoveFailed={() => queue.removeFailed()}
        onCancelAll={() => queue.cancelAll()}
        onDismiss={() => queue.dismiss()}
      />
    </>
  );
}
