import {
  DELETED_KEPT_DAYS,
  type LibraryCounts,
  type LibraryView,
  type Project,
} from '@shotroom/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { SessionEndedError } from '../api/http';
import { listAllProjects } from '../crm/projectsApi';
import { Button } from '../ui/Button';

const FILTER_LABELS: Record<LibraryView, string> = {
  all: 'All',
  attention: 'Needs attention',
  processing: 'In progress',
  deleted: 'Recently deleted',
};

/** The filter chips (a filter shows only when it has photos) and the studio's tags. */
export function LibraryFilters({
  view,
  tag,
  counts,
  tags,
  onChoose,
}: {
  view: LibraryView;
  tag: string | null;
  counts: LibraryCounts;
  tags: readonly { name: string; count: number }[];
  onChoose: (view: LibraryView, tag: string | null) => void;
}) {
  return (
    <>
      <div className="chips" role="group" aria-label="Show">
        {(['all', 'attention', 'processing', 'deleted'] as const).map((key) =>
          key === 'all' || key === view || counts[key] > 0 ? (
            <button
              key={key}
              className={key === 'attention' ? 'chip chip-attention' : 'chip'}
              aria-pressed={view === key && !tag}
              onClick={() => onChoose(key, null)}
            >
              {FILTER_LABELS[key]} <span className="chip-count">{counts[key]}</span>
            </button>
          ) : null,
        )}
        {tags.length > 0 && <span className="chips-divider" aria-hidden="true" />}
        {tags.map((known) => (
          <button
            key={known.name}
            className="chip chip-tag"
            aria-pressed={tag === known.name}
            onClick={() => onChoose('all', tag === known.name ? null : known.name)}
          >
            {known.name} <span className="chip-count">{known.count}</span>
          </button>
        ))}
      </div>
      {view === 'deleted' && (
        <p className="muted">
          Deleted photos stay here for {DELETED_KEPT_DAYS} days, then their files are removed for
          good.
        </p>
      )}
    </>
  );
}

/** The studio's projects, newest first, for the upload dialog and Move. */
export function useProjectChoices(onSessionEnded: () => void): Project[] | null {
  const [projects, setProjects] = useState<Project[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    listAllProjects(controller.signal)
      .then(setProjects)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof SessionEndedError) onSessionEnded();
        else setProjects([]);
      });
    return () => controller.abort();
  }, [onSessionEnded]);
  return projects;
}

/** The heading with its actions (Select, Add photos), and the loading line. */
export function LibraryHead({
  title,
  showActions,
  canSelect,
  onSelect,
  addButton,
  error,
  loading,
}: {
  title: string;
  showActions: boolean;
  /** Null while selecting: the selection bar is shown instead. */
  canSelect: boolean | null;
  onSelect: () => void;
  addButton: ReactNode;
  error: string | null;
  loading: boolean;
}) {
  return (
    <>
      <div className="library-head">
        <h2 id="library-heading">{title}</h2>
        {showActions && (
          <div className="library-actions">
            {canSelect !== null && (
              <Button variant="ghost" disabled={!canSelect} onClick={onSelect}>
                Select
              </Button>
            )}
            {addButton}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {loading && !error && <p className="crm-k">Loading your photos…</p>}
    </>
  );
}
