import type { Project } from '@shotroom/shared';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { defaultProject, lastUploadProject } from './projectChoice';

type Choice = Pick<Project, 'id' | 'name' | 'isImported'>;

/** A dialog that opens itself as a modal. Escape and Cancel close it; `onClose` runs once either way. */
function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return dialog;
}

/** The project list as a labelled select. Required: there is no "no project". */
function ProjectSelect({
  projects,
  value,
  onChange,
  label,
  hint,
}: {
  projects: readonly Choice[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      >
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </select>
      {hint && (
        <span id={`${id}-hint`} className="hint">
          {hint}
        </span>
      )}
    </div>
  );
}

function NoProjects() {
  return (
    <p className="muted">
      Every photo belongs to a project, and your studio has none yet.{' '}
      <Link className="text-link" to="/enquiries">
        Log an enquiry and confirm the deal
      </Link>{' '}
      to make one.
    </p>
  );
}

/**
 * Asked before files are sent: which project they belong to. Starts on the page's project, else the
 * last one used, else the most recent. Cancel sends nothing. On an event's page (`pageEvent`) the
 * project and event are the page's, and the dialog only confirms them.
 */
export function UploadDialog({
  fileCount,
  projects,
  pageProjectId = null,
  pageEvent = null,
  onStart,
  onCancel,
}: {
  fileCount: number;
  /** Null while loading. */
  projects: readonly Choice[] | null;
  pageProjectId?: string | null;
  /** The event whose page this is: the files are filed under it, in its project. */
  pageEvent?: { id: string; name: string } | null;
  onStart: (project: Choice & { event?: { id: string; name: string } | null }) => void;
  onCancel: () => void;
}) {
  const dialog = useModal();
  const started = useRef(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const value =
    chosen ??
    (projects
      ? defaultProject(projects, { pageProjectId, lastUsedId: lastUploadProject() })
      : null);
  const files = fileCount === 1 ? '1 photo' : `${fileCount} photos`;

  function submit(event: FormEvent) {
    event.preventDefault();
    const project = projects?.find(
      (candidate) => candidate.id === (pageEvent ? pageProjectId : value),
    );
    if (!project) return;
    started.current = true;
    onStart(pageEvent ? { ...project, event: pageEvent } : project);
    dialog.current?.close();
  }

  return (
    <dialog
      ref={dialog}
      className="share-dialog"
      aria-labelledby="upload-dialog-title"
      onClose={() => {
        if (!started.current) onCancel();
      }}
    >
      <form onSubmit={submit}>
        <h3 id="upload-dialog-title">Upload {files}</h3>
        {projects === null && <p className="muted">Loading your projects…</p>}
        {projects?.length === 0 && <NoProjects />}
        {pageEvent && projects && (
          <p>
            Into {pageEvent.name}, in{' '}
            {projects.find((candidate) => candidate.id === pageProjectId)?.name ?? 'its project'}.
            You can move them later.
          </p>
        )}
        {!pageEvent && projects && projects.length > 0 && value && (
          <ProjectSelect
            label="Project"
            projects={projects}
            value={value}
            onChange={setChosen}
            hint="The photos are filed under this project. You can move them later."
          />
        )}
        <div className="actions">
          <button type="submit" disabled={!value}>
            Upload {files}
          </button>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

/**
 * Moves the selected photos to another project. The server refuses photos that are in a share link
 * of their project; its words (with the link names) are shown here.
 */
export function MoveDialog({
  count,
  projects,
  currentProjectId = null,
  onMove,
  onClose,
}: {
  count: number;
  projects: readonly Choice[] | null;
  /** The project the photos are in, when they are all in one: it is not offered. */
  currentProjectId?: string | null;
  /** Resolves with how many moved; rejects with the reason. */
  onMove: (project: Choice) => Promise<number>;
  onClose: (moved: { count: number; project: Choice } | null) => void;
}) {
  const dialog = useModal();
  const result = useRef<{ count: number; project: Choice } | null>(null);
  const others = (projects ?? []).filter((project) => project.id !== currentProjectId);
  const [chosen, setChosen] = useState<string | null>(null);
  const value = chosen ?? others[0]?.id ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const photos = count === 1 ? '1 photo' : `${count} photos`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const project = others.find((candidate) => candidate.id === value);
    if (!project) return;
    setBusy(true);
    setError(null);
    try {
      result.current = { count: await onMove(project), project };
      dialog.current?.close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The photos could not be moved.');
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="share-dialog"
      aria-labelledby="move-dialog-title"
      onClose={() => onClose(result.current)}
    >
      <form onSubmit={(event) => void submit(event)}>
        <h3 id="move-dialog-title">Move {photos}</h3>
        {projects === null && <p className="muted">Loading your projects…</p>}
        {projects && others.length === 0 && (
          <p className="muted">There is no other project to move them to.</p>
        )}
        {value && (
          <ProjectSelect
            label="To project"
            projects={others}
            value={value}
            onChange={setChosen}
            hint="Photos leave their event, since events belong to one project."
          />
        )}
        {error && (
          <p role="alert" className="bad">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={!value || busy}>
            {busy ? 'Moving…' : `Move ${photos}`}
          </button>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
