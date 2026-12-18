import {
  CONFLICT_MESSAGE,
  DELIVERY_STATUSES,
  INSTALMENT_STATUS_LABELS,
  PROJECT_TABS,
  PROJECT_TAB_LABELS,
  formatRupees,
  rupeesToPaise,
  type ActivityItem,
  type DeliveryStatus,
  type Instalment,
  type PhotographerClashesResponse,
  type ProjectDetail,
  type ProjectEvent,
  type ProjectTab,
  type ShareSummary,
} from '@shotroom/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { ActivityLine } from '../activity/ActivityPage';
import { listActivity } from '../activity/api';
import { useCursorList } from '../api/useCursorList';
import { RequestError, newIdempotencyKey, versionConflictOf } from '../api/http';
import { SessionEndedError } from '../photos/api';
import { LinkRow } from '../shares/LinksPage';
import { ShareDialog } from '../shares/ShareDialog';
import { listShares } from '../shares/api';
import { handOverFiles } from '../upload/handOver';
import { AddPhotosButton } from '../upload/UploadDropZone';
import { UploadPanel } from '../upload/UploadPanel';
import { Button, ButtonLink } from '../ui/Button';
import { Chip } from '../ui/ChipToggle';
import { DataTable } from '../ui/DataTable';
import { FormField, SelectField, TextAreaField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import {
  DELIVERY_STATUS_LABELS,
  DELIVERY_STATUS_TONES,
  EVENT_ROLE_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_TONES,
  errorText,
  formatCalendarDay,
  formatEventDays,
  formatEventRange,
} from './format';
import {
  InstalmentPlanEditor,
  instalmentRow,
  paiseToRupees,
  planOf,
  type InstalmentRow,
} from './InstalmentPlan';
import {
  deleteProject,
  getProject,
  projectPhotoIds,
  putInstalments,
  setDelivery,
  updateProject,
} from './projectsApi';
import { listPhotographerClashes } from './teamApi';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; project: ProjectDetail }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

const isTab = (value: string | undefined): value is ProjectTab =>
  (PROJECT_TABS as readonly string[]).includes(value ?? '');

/**
 * One project, in six tabs: Overview (the team per event, what is next, the client, the delivery),
 * Events, Photos, Gallery (its share links), Payments (the instalment plan) and Activity. The header
 * says the wedding day, venue, status and what is paid, with Share gallery and Upload.
 */
export function ProjectPage({
  onSessionEnded,
  isOwner = false,
  tab: fixedTab,
}: {
  onSessionEnded: () => void;
  isOwner?: boolean;
  /** For /projects/:id/photos, which has no :tab. */
  tab?: ProjectTab;
}) {
  const { projectId = '', tab: tabParam } = useParams();
  const tab: ProjectTab = fixedTab ?? (isTab(tabParam) ? tabParam : 'overview');
  // A new key for each project, so nothing of the last one shows while the next loads.
  return (
    <ProjectView
      key={projectId}
      projectId={projectId}
      tab={tab}
      isOwner={isOwner}
      onSessionEnded={onSessionEnded}
    />
  );
}

function ProjectView({
  projectId,
  tab,
  isOwner,
  onSessionEnded,
}: {
  projectId: string;
  tab: ProjectTab;
  isOwner: boolean;
  onSessionEnded: () => void;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [share, setShare] = useState<
    { kind: 'closed' } | { kind: 'finding' } | { kind: 'open'; imageIds: string[] }
  >({ kind: 'closed' });
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [shareRound, setShareRound] = useState(0);
  const navigate = useNavigate();

  const reload = useCallback(
    (signal?: AbortSignal) =>
      getProject(projectId, signal)
        .then((project) => setLoad({ kind: 'ready', project }))
        .catch((failure: unknown) => {
          if (signal?.aborted) return;
          if (failure instanceof SessionEndedError) return onSessionEnded();
          if (failure instanceof RequestError && failure.status === 404) {
            return setLoad({ kind: 'missing' });
          }
          setLoad({ kind: 'error', message: errorText(failure, 'Could not load the project.') });
        }),
    [projectId, onSessionEnded],
  );

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  async function openShare() {
    setShare({ kind: 'finding' });
    setShareNote(null);
    try {
      const imageIds = await projectPhotoIds(projectId);
      if (imageIds.length === 0) {
        setShare({ kind: 'closed' });
        setShareNote('This project has no photos yet. Add them under Photos, then share them.');
        return;
      }
      setShare({ kind: 'open', imageIds });
    } catch (failure) {
      setShare({ kind: 'closed' });
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setShareNote(errorText(failure, "Could not find the project's photos."));
    }
  }

  if (load.kind === 'loading') return <p className="crm-k">Loading the project…</p>;
  if (load.kind === 'missing') {
    return (
      <section className="crm">
        <h1>Project not found</h1>
        <p>
          It may have been removed. <Link to="/projects">See all projects</Link>.
        </p>
      </section>
    );
  }
  if (load.kind === 'error') {
    return (
      <p role="alert" className="crm-error">
        {load.message}
      </p>
    );
  }

  const { project } = load;
  const replace = (next: ProjectDetail) => setLoad({ kind: 'ready', project: next });

  return (
    <section className="crm" aria-labelledby="project-heading">
      <header className="crm-header">
        <div>
          <nav aria-label="Breadcrumb" className="crm-crumbs">
            <Link to="/projects">Projects</Link> / {project.name}
          </nav>
          <h1 id="project-heading">{project.name}</h1>
          <p className="project-line">{projectLine(project)}</p>
        </div>
        <div className="crm-actions">
          <Button
            variant="ghost"
            onClick={() => void openShare()}
            disabled={share.kind === 'finding'}
          >
            {share.kind === 'finding' ? 'Finding photos…' : 'Share gallery'}
          </Button>
          {/* On the Photos tab the library has its own "Add photos". */}
          {tab !== 'photos' && (
            <AddPhotosButton
              label="Upload"
              onFiles={(files) => {
                handOverFiles(project.id, files);
                void navigate(`/projects/${project.id}/photos`);
              }}
            />
          )}
        </div>
      </header>
      {shareNote && (
        <p role="status" className="crm-note" style={{ marginBottom: 'var(--space-5)' }}>
          {shareNote}
        </p>
      )}

      <nav aria-label="Project" className="crm-tabs">
        <ul>
          {PROJECT_TABS.map((key) => (
            <li key={key}>
              <NavLink
                to={
                  key === 'overview' ? `/projects/${project.id}` : `/projects/${project.id}/${key}`
                }
                end
              >
                {PROJECT_TAB_LABELS[key]}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {tab === 'overview' && (
        <OverviewTab
          project={project}
          isOwner={isOwner}
          onChanged={replace}
          onSessionEnded={onSessionEnded}
        />
      )}
      {tab === 'events' && <EventsTab project={project} />}
      {tab === 'photos' && (
        <UploadPanel
          project={{ id: project.id, name: project.name }}
          onSessionEnded={onSessionEnded}
        />
      )}
      {tab === 'gallery' && (
        <GalleryTab project={project} shareRound={shareRound} onSessionEnded={onSessionEnded} />
      )}
      {tab === 'payments' && (
        <PaymentsTab project={project} onChanged={replace} onSessionEnded={onSessionEnded} />
      )}
      {tab === 'activity' && <ActivityTab project={project} onSessionEnded={onSessionEnded} />}

      {share.kind === 'open' && (
        <ShareDialog
          project={{ id: project.id, name: project.name }}
          imageIds={share.imageIds}
          onClose={() => {
            setShare({ kind: 'closed' });
            setShareRound((n) => n + 1);
            // A new link moves the delivery to "Gallery sent".
            void reload();
          }}
        />
      )}
    </section>
  );
}

/** "Wedding 14 Feb 2027 · Rambagh Palace · Confirmed · Paid ₹0 of ₹3,00,000". */
export function projectLine(project: ProjectDetail): string {
  if (project.isImported) return 'Photos and links from before projects';
  const venue = project.events.find((event) => event.venue)?.venue;
  return [
    `Wedding ${project.weddingDate ? formatCalendarDay(project.weddingDate) : 'date not set'}`,
    venue,
    PROJECT_STATUS_LABELS[project.status],
    `Paid ${formatRupees(project.paidPaise)} of ${formatRupees(project.totalPaise)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What comes next: the next scheduled event from today, else the next unpaid instalment. */
export function nextLine(project: ProjectDetail, today: string): string | null {
  const event = project.events
    .filter((item) => item.status === 'SCHEDULED' && (item.dateTo ?? item.dateFrom ?? '') >= today)
    .sort((a, b) => (a.dateFrom ?? '').localeCompare(b.dateFrom ?? ''))[0];
  if (event) return `${event.name}, ${formatEventRange(event)}`;
  const due = project.instalments.find((item) => item.status !== 'PAID');
  if (due) {
    return `Instalment ${due.number}, ${formatRupees(due.amountPaise)} due ${formatCalendarDay(due.dueDate)}`;
  }
  if (project.deliveryStatus !== 'DELIVERED' && project.deliveryDueDate) {
    return `Photos due ${formatCalendarDay(project.deliveryDueDate)}`;
  }
  return null;
}

/** Today in India, as YYYY-MM-DD. */
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

type Clashes = PhotographerClashesResponse['clashes'];

function OverviewTab({
  project,
  isOwner,
  onChanged,
  onSessionEnded,
}: {
  project: ProjectDetail;
  isOwner: boolean;
  onChanged: (project: ProjectDetail) => void;
  onSessionEnded: () => void;
}) {
  // Each person on this project's events, and their clashes from today on.
  const [clashes, setClashes] = useState<Map<string, Clashes>>(new Map());
  const people = [
    ...new Set(project.events.flatMap((event) => event.photographers.map((person) => person.id))),
  ].sort();
  const peopleKey = people.join(',');

  useEffect(() => {
    if (!peopleKey) return;
    const controller = new AbortController();
    Promise.all(
      peopleKey.split(',').map(async (id) => {
        const found = await listPhotographerClashes(id, controller.signal).catch(() => []);
        return [id, found] as const;
      }),
    )
      .then((pairs) => setClashes(new Map(pairs)))
      .catch(() => {});
    return () => controller.abort();
  }, [peopleKey]);

  /** The other event this person is also on, on a day of this one. */
  function clashOf(personId: string, event: ProjectEvent) {
    for (const clash of clashes.get(personId) ?? []) {
      if (clash.event.id === event.id) return clash.with;
      if (clash.with.id === event.id) return clash.event;
    }
    return null;
  }

  const next = nextLine(project, istToday());
  const events = project.events.filter((event) => event.status === 'SCHEDULED');

  return (
    <div className="crm-split">
      <div className="crm-wide">
        <p className="crm-next">
          <span className="crm-k">Next:</span> {next ?? 'Nothing planned'}
        </p>
        <div className="crm-card">
          <h2 className="crm-k crm-card-title">Team per event</h2>
          {events.length === 0 ? (
            <p className="crm-k">
              No events yet.{' '}
              <Link className="text-link" to={`/projects/${project.id}/events/new`}>
                Add the first one
              </Link>
              .
            </p>
          ) : (
            <ul className="crm-team-events">
              {events.map((event) => (
                <li key={event.id}>
                  <div>
                    <Link className="text-link" to={`/projects/${project.id}/events/${event.id}`}>
                      {event.name}
                    </Link>{' '}
                    <span className="crm-k">{formatEventRange(event)}</span>
                  </div>
                  {event.photographers.length === 0 ? (
                    <span className="crm-k">No one yet</span>
                  ) : (
                    <ul className="crm-chips" aria-label={`Team for ${event.name}`}>
                      {event.photographers.map((person) => {
                        const other = clashOf(person.id, event);
                        return (
                          <li key={person.id}>
                            <Chip>
                              {person.name}
                              {person.role && (
                                <span className="ui-chip-role">
                                  , {EVENT_ROLE_LABELS[person.role]}
                                </span>
                              )}
                              {other && (
                                <span className="crm-clash">
                                  {' '}
                                  · Also on {other.name} ({other.project.name})
                                </span>
                              )}
                            </Chip>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="crm-card">
          <div className="crm-k">Client</div>
          <div className="crm-client-name">
            {project.client ? (
              <Link className="text-link" to={`/clients/${project.client.id}`}>
                {project.client.name}
              </Link>
            ) : (
              'No client'
            )}
          </div>
          <dl className="crm-facts" style={{ margin: 0 }}>
            <dt>Phone</dt>
            <dd>{project.client?.phone ?? '–'}</dd>
            <dt>Email</dt>
            <dd>{project.client?.email ?? '–'}</dd>
            <dt>Status</dt>
            <dd>
              <StatusDot tone={PROJECT_STATUS_TONES[project.status]}>
                {PROJECT_STATUS_LABELS[project.status]}
              </StatusDot>
            </dd>
            {project.retainUntil && (
              <>
                <dt>Photos kept until</dt>
                <dd>{formatCalendarDay(project.retainUntil)}</dd>
              </>
            )}
          </dl>
        </div>
      </div>

      {!project.isImported && (
        <div className="crm-side crm-side-stack">
          <DeliveryCard
            project={project}
            isOwner={isOwner}
            onChanged={onChanged}
            onSessionEnded={onSessionEnded}
          />
          <DetailsCard project={project} onChanged={onChanged} onSessionEnded={onSessionEnded} />
          {isOwner && <DeleteProjectCard project={project} onSessionEnded={onSessionEnded} />}
        </div>
      )}
    </div>
  );
}

/**
 * Deletes the project, for the owner, after asking once. A project with photos is refused by the
 * server with how many it has: move or delete them first.
 */
function DeleteProjectCard({
  project,
  onSessionEnded,
}: {
  project: ProjectDetail;
  onSessionEnded: () => void;
}) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await deleteProject(project.id);
      void navigate('/projects', { replace: true });
    } catch (failure) {
      setBusy(false);
      setConfirming(false);
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(errorText(failure, 'The project could not be deleted.'));
    }
  }

  return (
    <section className="crm-card crm-danger" aria-labelledby="delete-project-heading">
      <h2 id="delete-project-heading" className="crm-k crm-card-title">
        Delete project
      </h2>
      {!confirming ? (
        <>
          <p className="crm-note">
            Removes the project, its events and its payment plan from your lists. A project with
            photos can't be deleted: move or delete the photos first.
          </p>
          <Button variant="ghost" className="crm-danger-button" onClick={() => setConfirming(true)}>
            Delete project
          </Button>
        </>
      ) : (
        <div className="crm-confirm" role="group" aria-label="Confirm delete">
          <p className="crm-note">
            Delete <strong>{project.name}</strong>? You can't undo this from the app.
          </p>
          <div className="crm-actions">
            <Button
              className="crm-danger-button solid"
              onClick={() => void remove()}
              disabled={busy}
            >
              {busy ? 'Deleting…' : 'Yes, delete it'}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * The project's own details: name, wedding day, photos due and notes, edited with the version
 * read. A stale version keeps what was typed and says to reload.
 */
export function DetailsCard({
  project,
  onChanged,
  onSessionEnded,
}: {
  project: ProjectDetail;
  onChanged: (project: ProjectDetail) => void;
  onSessionEnded: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({
    name: project.name,
    weddingDate: project.weddingDate ?? '',
    deliveryDueDate: project.deliveryDueDate ?? '',
    notes: project.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function start() {
    setValues({
      name: project.name,
      weddingDate: project.weddingDate ?? '',
      deliveryDueDate: project.deliveryDueDate ?? '',
      notes: project.notes ?? '',
    });
    setError(null);
    setSaved(false);
    setEditing(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (values.name.trim() === '') return setError('Enter a project name.');
    setBusy(true);
    setError(null);
    try {
      onChanged(
        await updateProject(project.id, {
          version: project.version,
          name: values.name,
          weddingDate: values.weddingDate || null,
          deliveryDueDate: values.deliveryDueDate || null,
          notes: values.notes,
        }),
      );
      setEditing(false);
      setSaved(true);
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(
        versionConflictOf(failure)
          ? CONFLICT_MESSAGE
          : errorText(failure, 'The project could not be saved.'),
      );
    } finally {
      setBusy(false);
    }
  }

  const set = (field: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  if (!editing) {
    return (
      <section className="crm-card" aria-labelledby="details-heading">
        <div className="crm-panel-top">
          <h2 id="details-heading" className="crm-k crm-card-title">
            Details
          </h2>
          <Button variant="ghost" onClick={start}>
            Edit details
          </Button>
        </div>
        <dl className="crm-facts" style={{ margin: 0 }}>
          <dt>Wedding</dt>
          <dd>{project.weddingDate ? formatCalendarDay(project.weddingDate) : '–'}</dd>
          <dt>Photos due</dt>
          <dd>{project.deliveryDueDate ? formatCalendarDay(project.deliveryDueDate) : '–'}</dd>
          <dt>Notes</dt>
          <dd className="crm-notes">{project.notes || '–'}</dd>
        </dl>
        {saved && (
          <p role="status" className="crm-note">
            Saved.
          </p>
        )}
      </section>
    );
  }

  return (
    <form
      className="crm-card crm-form"
      aria-labelledby="details-heading"
      noValidate
      onSubmit={(event) => void save(event)}
    >
      <h2 id="details-heading" className="crm-k crm-card-title">
        Edit details
      </h2>
      <FormField label="Project name" value={values.name} onChange={set('name')} required />
      <FormField
        label="Wedding date"
        type="date"
        value={values.weddingDate}
        onChange={set('weddingDate')}
      />
      <FormField
        label="Photos due"
        type="date"
        value={values.deliveryDueDate}
        onChange={set('deliveryDueDate')}
      />
      <TextAreaField label="Notes" value={values.notes} onChange={set('notes')} maxLength={5000} />
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      <div className="crm-actions">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save details'}
        </Button>
        <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Where the photos stand. Uploads and share links move it forward on their own; the studio marks it
 * delivered. Only the owner moves it back, with a reason.
 */
function DeliveryCard({
  project,
  isOwner,
  onChanged,
  onSessionEnded,
}: {
  project: ProjectDetail;
  isOwner: boolean;
  onChanged: (project: ProjectDetail) => void;
  onSessionEnded: () => void;
}) {
  const [back, setBack] = useState<DeliveryStatus | ''>('');
  const [reason, setReason] = useState('');
  // Mark delivered asks once: only the owner can move it back.
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const at = DELIVERY_STATUSES.indexOf(project.deliveryStatus);

  async function move(to: DeliveryStatus, why?: string) {
    setBusy(true);
    setError(null);
    try {
      onChanged(
        await setDelivery(project.id, {
          version: project.version,
          deliveryStatus: to,
          reason: why,
        }),
      );
      setBack('');
      setReason('');
      setConfirming(false);
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(versionConflictOf(failure) ? CONFLICT_MESSAGE : errorText(failure, ''));
    } finally {
      setBusy(false);
    }
  }

  async function complete() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await updateProject(project.id, { version: project.version, status: 'COMPLETED' }));
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(
        versionConflictOf(failure)
          ? CONFLICT_MESSAGE
          : errorText(failure, 'The project could not be marked completed.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="crm-card" aria-labelledby="delivery-heading">
      <h2 id="delivery-heading" className="crm-k crm-card-title">
        Delivery
      </h2>
      <p className="crm-big">
        <StatusDot tone={DELIVERY_STATUS_TONES[project.deliveryStatus]}>
          {DELIVERY_STATUS_LABELS[project.deliveryStatus]}
        </StatusDot>
      </p>
      <p className="crm-k">
        {project.deliveryDueDate
          ? `Photos due ${formatCalendarDay(project.deliveryDueDate)}`
          : 'No due day set'}
      </p>
      {project.deliveryStatus !== 'DELIVERED' && !confirming && (
        <Button onClick={() => setConfirming(true)} disabled={busy}>
          Mark delivered
        </Button>
      )}
      {confirming && (
        <div className="crm-confirm" role="group" aria-label="Confirm delivery">
          <p className="crm-note">
            {isOwner
              ? 'Mark all photos delivered? You can move it back later, with a reason.'
              : 'Mark all photos delivered? Only the studio owner can move it back.'}
          </p>
          <div className="crm-actions">
            <Button onClick={() => void move('DELIVERED')} disabled={busy}>
              {busy ? 'Saving…' : 'Yes, mark delivered'}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
              Not yet
            </Button>
          </div>
        </div>
      )}
      {isOwner && project.deliveryStatus === 'DELIVERED' && project.status === 'CONFIRMED' && (
        <div className="crm-confirm">
          <p className="crm-note">
            The photos are delivered. Close the project when nothing is left.
          </p>
          <Button variant="ghost" onClick={() => void complete()} disabled={busy}>
            Mark completed
          </Button>
        </div>
      )}
      {isOwner && at > 0 && (
        <form
          className="crm-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (back && reason.trim()) void move(back, reason);
          }}
        >
          <SelectField
            label="Move back to"
            value={back}
            onChange={(event) => setBack(event.target.value as DeliveryStatus | '')}
          >
            <option value="">Choose</option>
            {DELIVERY_STATUSES.slice(0, at).map((value) => (
              <option key={value} value={value}>
                {DELIVERY_STATUS_LABELS[value]}
              </option>
            ))}
          </SelectField>
          {back && (
            <>
              <FormField
                label="Why"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                required
              />
              <Button type="submit" variant="ghost" disabled={busy || !reason.trim()}>
                Move back
              </Button>
            </>
          )}
        </form>
      )}
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
    </section>
  );
}

function EventsTab({ project }: { project: ProjectDetail }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // ?event=<id>, from a line of the activity log: that event's row is marked.
  const highlighted = params.get('event');
  const addEvent = `/projects/${project.id}/events/new`;
  const scheduled = project.events.filter((event) => event.status === 'SCHEDULED');
  const cancelled = project.events.length - scheduled.length;
  const days = scheduled
    .flatMap((event) => [event.dateFrom, event.dateTo ?? event.dateFrom])
    .filter((day): day is string => !!day)
    .sort();
  const summary = [
    scheduled.length === 1 ? '1 event' : `${scheduled.length} events`,
    days.length > 0 ? formatEventDays(days[0]!, days[days.length - 1]!) : null,
    cancelled > 0 ? `${cancelled} cancelled` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (project.events.length === 0) {
    return (
      <div className="crm-card crm-empty-state">
        <h2 className="crm-form-title">No events yet</h2>
        <p className="crm-k">
          Add each day of the booking: the haldi, the wedding, the reception. Give it a venue, a
          start time and who is shooting, and Home reminds you the day before.
        </p>
        <ButtonLink to={addEvent}>Add event</ButtonLink>
      </div>
    );
  }

  return (
    <div className="crm-wide">
      <div className="crm-tab-bar">
        <div>
          <h2 className="crm-tab-title">Events</h2>
          <p className="crm-k">{summary}</p>
        </div>
        <ButtonLink to={addEvent}>Add event</ButtonLink>
      </div>
      <div className="crm-card table-card">
        {
          <DataTable
            caption="Events"
            rows={project.events}
            rowKey={(event) => event.id}
            selectedKey={highlighted}
            rowLabel={(event) => `${event.name}, open the event and its photos`}
            onRowActivate={(event) => void navigate(`/projects/${project.id}/events/${event.id}`)}
            columns={[
              { key: 'name', header: 'Event', cell: (event) => event.name },
              {
                key: 'date',
                header: 'Dates',
                cell: (event) => <span className="nowrap">{formatEventRange(event)}</span>,
              },
              { key: 'start', header: 'Start', cell: (event) => event.startTime ?? '–' },
              { key: 'venue', header: 'Venue', cell: (event) => event.venue ?? '–' },
              {
                key: 'team',
                header: 'Team',
                cell: (event) =>
                  event.photographers.length === 0
                    ? '–'
                    : event.photographers.map((person) => person.name).join(', '),
              },
              {
                key: 'status',
                header: 'Status',
                cell: (event) =>
                  event.status === 'CANCELLED' ? (
                    <StatusDot tone="muted">Cancelled</StatusDot>
                  ) : (
                    <StatusDot tone="talking">Scheduled</StatusDot>
                  ),
              },
            ]}
          />
        }
      </div>
    </div>
  );
}

/**
 * The project's gallery links, each with copy, change, turn off and who looked. "Share gallery" is
 * in the project header, so it is not repeated here.
 */
function GalleryTab({
  project,
  shareRound,
  onSessionEnded,
}: {
  project: ProjectDetail;
  /** Goes up each time a link is made from the header, to load the list again. */
  shareRound: number;
  onSessionEnded: () => void;
}) {
  const [links, setLinks] = useState<ShareSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listShares(controller.signal)
      .then((all) => setLinks(all.filter((link) => link.project.id === project.id)))
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(errorText(failure, 'Could not load the gallery links.'));
      });
    return () => controller.abort();
  }, [project.id, onSessionEnded, round, shareRound]);

  const open = links?.filter((link) => link.state === 'ACTIVE').length ?? 0;
  return (
    <div className="crm-wide">
      <div className="crm-tab-bar">
        <div>
          <h2 className="crm-tab-title">Gallery links</h2>
          {links && (
            <p className="crm-k">
              {links.length === 0
                ? 'Share gallery, at the top, makes a link for the client.'
                : `${links.length === 1 ? '1 link' : `${links.length} links`} · ${open} open`}
            </p>
          )}
        </div>
        <ButtonLink variant="ghost" to="/links">
          All galleries
        </ButtonLink>
      </div>
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {!error && links === null && <p className="crm-k">Loading gallery links…</p>}
      {links && links.length > 0 && (
        <ul className="link-list" aria-label="Gallery links">
          {links.map((link) => (
            <LinkRow key={link.id} share={link} onChanged={() => setRound((n) => n + 1)} />
          ))}
        </ul>
      )}
    </div>
  );
}

const rowsOf = (instalments: readonly Instalment[]) =>
  instalments.map((item) => instalmentRow(item.dueDate, paiseToRupees(item.amountPaise)));

/** The instalment plan. It can be changed (with the total) while nothing is paid. */
function PaymentsTab({
  project,
  onChanged,
  onSessionEnded,
}: {
  project: ProjectDetail;
  onChanged: (project: ProjectDetail) => void;
  onSessionEnded: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [total, setTotal] = useState(paiseToRupees(project.totalPaise));
  const [rows, setRows] = useState<InstalmentRow[]>(() => rowsOf(project.instalments));
  const [key, setKey] = useState(newIdempotencyKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const totalPaise = total.trim() === '' ? 0 : rupeesToPaise(total);
  const anyPaid = project.instalments.some(
    (item) => item.status === 'PAID' || item.status === 'PART_PAID',
  );

  async function save() {
    const plan = planOf(rows);
    if (totalPaise === null) return setError('Enter the total in rupees, such as 300000.');
    if (
      plan === null ||
      (plan.length > 0 && plan.reduce((sum, item) => sum + item.amountPaise, 0) !== totalPaise)
    ) {
      return setError(
        'Give each instalment a due day and an amount; together they make the total.',
      );
    }
    setBusy(true);
    setError(null);
    try {
      onChanged(
        await putInstalments(
          project.id,
          { version: project.version, totalPaise, instalments: plan },
          key,
        ),
      );
      setEditing(false);
      setKey(newIdempotencyKey());
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setKey(newIdempotencyKey());
      // The plan stays as typed; a stale version says to reload.
      setError(versionConflictOf(failure) ? CONFLICT_MESSAGE : errorText(failure, ''));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="crm-card crm-wide" aria-labelledby="instalments-heading">
      <h2 id="instalments-heading" className="crm-k crm-card-title">
        Instalment plan
      </h2>
      <p className="crm-big">
        Paid {formatRupees(project.paidPaise)} of {formatRupees(project.totalPaise)}
      </p>
      <p className="crm-note">
        Payments start with the next update. Until then nothing is marked paid.
      </p>
      {editing ? (
        <>
          <FormField
            label="Total (₹)"
            inputMode="decimal"
            value={total}
            onChange={(event) => setTotal(event.target.value)}
            disabled={busy}
          />
          <InstalmentPlanEditor
            rows={rows}
            onChange={setRows}
            totalPaise={totalPaise}
            disabled={busy}
          />
          {error && (
            <p role="alert" className="crm-error">
              {error}
            </p>
          )}
          <div className="crm-actions">
            <Button onClick={() => void save()} disabled={busy}>
              {busy ? 'Saving…' : 'Save plan'}
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          {project.instalments.length === 0 ? (
            <p className="crm-k">No instalments yet.</p>
          ) : (
            <DataTable
              caption="Instalments"
              rows={project.instalments}
              rowKey={(item) => item.id}
              columns={[
                { key: 'number', header: 'No.', cell: (item) => `Instalment ${item.number}` },
                { key: 'due', header: 'Due', cell: (item) => formatCalendarDay(item.dueDate) },
                {
                  key: 'amount',
                  header: 'Amount',
                  align: 'end',
                  cell: (item) => <span className="tabular">{formatRupees(item.amountPaise)}</span>,
                },
                {
                  key: 'status',
                  header: 'Status',
                  cell: (item) =>
                    item.overdue ? (
                      <StatusDot tone="alert">Overdue</StatusDot>
                    ) : (
                      <StatusDot tone={item.status === 'PAID' ? 'booked' : 'ink'}>
                        {INSTALMENT_STATUS_LABELS[item.status]}
                      </StatusDot>
                    ),
                },
              ]}
            />
          )}
          {!anyPaid && (
            <div className="crm-actions" style={{ marginTop: 'var(--space-4)' }}>
              <Button
                variant="ghost"
                onClick={() => {
                  setTotal(paiseToRupees(project.totalPaise));
                  setRows(
                    project.instalments.length > 0
                      ? rowsOf(project.instalments)
                      : [instalmentRow(), instalmentRow(), instalmentRow()],
                  );
                  setError(null);
                  setEditing(true);
                }}
              >
                {project.instalments.length > 0 ? 'Change plan' : 'Plan instalments'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ActivityTab({
  project,
  onSessionEnded,
}: {
  project: ProjectDetail;
  onSessionEnded: () => void;
}) {
  const { items, error, nextCursor, loadingMore, loadMore } = useCursorList<ActivityItem>({
    key: project.id,
    load: (cursor, signal) => listActivity({ projectId: project.id, cursor, signal }),
    idOf: (item) => item.id,
    onSessionEnded,
    fallback: 'Could not load the activity.',
  });
  return (
    <div className="crm-card crm-wide">
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {!error && items === null && <p className="crm-k">Loading activity…</p>}
      {items?.length === 0 && <p className="crm-k">Nothing has happened on this project yet.</p>}
      {items && items.length > 0 && (
        <ol className="activity-list" aria-label="Activity, newest first">
          {items.map((item) => (
            <ActivityLine key={item.id} item={item} />
          ))}
        </ol>
      )}
      {nextCursor && (
        <Button variant="ghost" onClick={() => void loadMore()} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : 'Show more'}
        </Button>
      )}
    </div>
  );
}
