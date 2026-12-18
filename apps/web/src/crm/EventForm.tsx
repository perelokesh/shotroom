import {
  EVENT_STATUSES,
  REMINDER_NOTE,
  REMINDER_OPTIONS,
  createEventRequestSchema,
  updateEventRequestSchema,
  type EventClash,
  type EventStatus,
  type Photographer,
  type ProjectDetail,
  type ProjectEvent,
  type UpdateEventRequest,
} from '@shotroom/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { versionConflictOf } from '../api/http';
import { SessionEndedError } from '../photos/api';
import { Button, ButtonLink } from '../ui/Button';
import { SelectField } from '../ui/FormField';
import {
  CrewPicker,
  DoubleBookingWarning,
  EVENT_FIELD_ERRORS,
  EventFieldset,
  emptyEventDraft,
  eventRequest,
  type EventDraft,
  type EventFieldErrors,
} from './EventFields';
import { createEvent, doubleBookingOf, updateEvent } from './eventsApi';
import { EVENT_STATUS_LABELS, errorText, fieldErrors, focusFirstInvalid } from './format';
import { getProject } from './projectsApi';
import { listActiveTeam } from './teamApi';

const CREW_ID = 'event-crew';

/** An event as a draft, to edit it. */
function draftOf(event: ProjectEvent): EventDraft {
  return emptyEventDraft({
    name: event.name,
    dateFrom: event.dateFrom ?? '',
    dateTo: event.dateTo && event.dateTo !== event.dateFrom ? event.dateTo : '',
    startTime: event.startTime ?? '',
    venue: event.venue ?? '',
    crew: new Map(event.photographers.map((person) => [person.id, person.role ?? ''])),
  });
}

/**
 * Adds an event to a project, or changes one (with /edit): the days, the venue and who is shooting
 * as what, and its status (cancelling it). Someone who is already on another event those days is not
 * booked twice without the studio saying so. If someone else changed the event first, the save is
 * refused and what was typed stays.
 */
export function EventForm({ onSessionEnded }: { onSessionEnded: () => void }) {
  const { projectId = '', eventId } = useParams();
  return (
    <EventFormView
      key={`${projectId}/${eventId ?? 'new'}`}
      projectId={projectId}
      eventId={eventId ?? null}
      onSessionEnded={onSessionEnded}
    />
  );
}

function EventFormView({
  projectId,
  eventId,
  onSessionEnded,
}: {
  projectId: string;
  eventId: string | null;
  onSessionEnded: () => void;
}) {
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [editing, setEditing] = useState<ProjectEvent | null>(null);
  const [team, setTeam] = useState<Photographer[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<EventDraft>(() => emptyEventDraft());
  const change = (next: Partial<EventDraft>) => setDraft((current) => ({ ...current, ...next }));
  const [status, setStatus] = useState<EventStatus>('SCHEDULED');
  const [reminder, setReminder] = useState<string>(REMINDER_OPTIONS[0]);
  const [errors, setErrors] = useState<EventFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<EventClash[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getProject(projectId, controller.signal), listActiveTeam(controller.signal)])
      .then(([loadedProject, people]) => {
        setProject(loadedProject);
        if (eventId) {
          const event = loadedProject.events.find((item) => item.id === eventId);
          if (!event) return setLoadError('This event does not exist any more.');
          setEditing(event);
          setDraft(draftOf(event));
          setStatus(event.status);
          // Someone taken off the team since stays on the events they were already on.
          const extra = event.photographers
            .filter((person) => !people.some((other) => other.id === person.id))
            .map((person) => ({
              id: person.id,
              name: person.name,
              email: null,
              phone: null,
              professions: [],
              active: person.active,
              version: 0,
              createdAt: '',
            }));
          setTeam([...people, ...extra]);
        } else {
          setTeam(people);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setLoadError(errorText(failure, 'Could not load the project.'));
      });
    return () => controller.abort();
  }, [projectId, eventId, onSessionEnded]);

  const request = () => eventRequest(draft, team ?? []);
  const editRequest = (event: ProjectEvent): UpdateEventRequest => ({
    ...request(),
    version: event.version,
    status,
  });

  async function save(acknowledgeClash: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await updateEvent(editing.id, { ...editRequest(editing), acknowledgeClash });
        void navigate(`/projects/${projectId}/events/${editing.id}`);
      } else {
        await createEvent(projectId, { ...request(), acknowledgeClash });
        void navigate(`/projects/${projectId}/events`);
      }
    } catch (failure) {
      setBusy(false);
      if (failure instanceof SessionEndedError) return onSessionEnded();
      const booked = doubleBookingOf(failure);
      if (booked) return setClashes(booked.clashes);
      setClashes(null);
      // A stale version: the message says to reload, and the draft stays as typed.
      if (versionConflictOf(failure)) return setError(errorText(failure, ''));
      setError(errorText(failure, 'The event could not be saved.'));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = editing
      ? updateEventRequestSchema.safeParse(editRequest(editing))
      : createEventRequestSchema.safeParse(request());
    if (!checked.success) {
      setErrors(fieldErrors(checked.error.issues, EVENT_FIELD_ERRORS));
      focusFirstInvalid(event.currentTarget);
      return;
    }
    setErrors({});
    void save(false);
  }

  function cancelDoubleBooking() {
    setClashes(null);
    document.getElementById(CREW_ID)?.focus();
  }

  if (loadError) {
    return (
      <p role="alert" className="crm-error">
        {loadError}
      </p>
    );
  }
  if (!project || !team) return <p className="crm-k">Loading…</p>;
  const title = editing ? `Edit ${editing.name}` : 'Add event';
  const back = editing
    ? `/projects/${project.id}/events/${editing.id}`
    : `/projects/${project.id}/events`;

  return (
    <section className="crm crm-event-form" aria-labelledby="event-form-heading">
      <nav aria-label="Breadcrumb" className="crm-crumbs">
        <Link to="/projects">Projects</Link> /{' '}
        <Link to={`/projects/${project.id}`}>{project.name}</Link> / {title}
      </nav>
      <header className="crm-header">
        <div>
          <h1 id="event-form-heading">{title}</h1>
          <p>The days, the venue and who is shooting.</p>
        </div>
      </header>

      <form
        className="crm-card crm-form"
        style={{ gap: 'var(--space-6)' }}
        noValidate
        onSubmit={submit}
      >
        <EventFieldset
          draft={draft}
          onChange={(next) => {
            change(next);
            setClashes(null);
          }}
          errors={errors}
          nameAutoFocus={!editing}
        />

        <CrewPicker
          id={CREW_ID}
          team={team}
          crew={draft.crew}
          onChange={(crew) => {
            change({ crew });
            setClashes(null);
          }}
          error={errors.photographers}
        />

        <fieldset className="crm-fieldset crm-grid-2">
          <legend>Status and reminder</legend>
          {editing ? (
            <SelectField
              label="Status"
              value={status}
              onChange={(next) => setStatus(next.target.value as EventStatus)}
              hint="A cancelled event stays on the project, and no longer counts as a clash."
            >
              {EVENT_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {EVENT_STATUS_LABELS[value]}
                </option>
              ))}
            </SelectField>
          ) : null}
          <SelectField
            label="Reminder"
            value={reminder}
            onChange={(next) => setReminder(next.target.value)}
            hint={`${REMINDER_NOTE} This choice is not saved.`}
          >
            {REMINDER_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SelectField>
        </fieldset>

        {clashes && (
          <DoubleBookingWarning
            clashes={clashes}
            busy={busy}
            onAddAnyway={() => void save(true)}
            onCancel={cancelDoubleBooking}
          />
        )}
        {error && (
          <p role="alert" className="crm-error">
            {error}
          </p>
        )}

        <div className="crm-form-footer">
          <span className="crm-k">Saved to {project.name}</span>
          <div className="crm-actions">
            <ButtonLink variant="ghost" to={back}>
              Cancel
            </ButtonLink>
            <Button type="submit" disabled={busy || clashes !== null}>
              {busy && !clashes ? 'Saving…' : 'Save event'}
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
