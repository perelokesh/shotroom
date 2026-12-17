import {
  DELETED_KEPT_DAYS,
  type LibraryCounts,
  type LibraryView,
  type Project,
} from '@shotroom/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { SessionEndedError } from '../api/http';
import { listAllProjects } from '../crm/projectsApi';

const FILTER_LABELS: Record<LibraryView, string> = {
  all: 'All',
  attention: 'Needs attention',
  processing: 'In progress',
  deleted: 'Recently deleted',
};

/** All photos only: which project the library shows. */
export function ProjectFilter({
  projects,
  value,
  onChange,
}: {
  projects: readonly Project[];
  value: string | null;
  onChange: (projectId: string | null) => void;
}) {
  return (
    <label className="library-filter">
      <span className="visually-hidden">Project</span>
      <select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">All projects</option>
        {projects.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.name}
          </option>
        ))}
      </select>
    </label>
  );
}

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

/** The studio's projects, newest first, for the upload dialog, Move and the filter. */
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

/** The heading with its actions (project filter, Select, Add photos), and the loading line. */
export function LibraryHead({
  title,
  showActions,
  filter,
  canSelect,
  onSelect,
  addButton,
  error,
  loading,
}: {
  title: string;
  showActions: boolean;
  /** All photos only: the project filter, shown once there are projects. */
  filter: {
    projects: readonly Project[] | null;
    value: string | null;
    onChange: (projectId: string | null) => void;
  } | null;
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
            {filter?.projects && filter.projects.length > 0 && (
              <ProjectFilter {...filter} projects={filter.projects} />
            )}
            {canSelect !== null && (
              <button className="quiet" disabled={!canSelect} onClick={onSelect}>
                Select
              </button>
            )}
            {addButton}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      {loading && !error && <p className="muted">Loading your photos…</p>}
    </>
  );
}
