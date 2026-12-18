import {
  createEventRequestSchema,
  type EventClash,
  type Photographer,
  type ProjectDetail,
} from '@shotroom/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { SessionEndedError } from '../photos/api';
import { Button, ButtonLink } from '../ui/Button';
import { SelectField } from '../ui/FormField';
import {
  CrewPicker,
  DoubleBookingWarning,
  EVENT_FIELD_ERRORS,
  EventFieldset,
  eventRequest,
  useEventDraft,
  type EventFieldErrors,
} from './EventFields';
import { createEvent, doubleBookingOf } from './eventsApi';
import { errorText, fieldErrors, focusFirstInvalid } from './format';
import { getProject } from './projectsApi';
import { listActiveTeam } from './teamApi';

const CREW_ID = 'event-crew';

/**
 * Adds an event to a project: the day, the place, how long, and who is shooting as what. Someone who
 * is already on another event that day is not booked twice without the studio saying so.
 */
export function EventForm({ onSessionEnded }: { onSessionEnded: () => void }) {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [team, setTeam] = useState<Photographer[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, change] = useEventDraft();
  const [reminder, setReminder] = useState('week');
  const [errors, setErrors] = useState<EventFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<EventClash[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getProject(projectId, controller.signal), listActiveTeam(controller.signal)])
      .then(([loadedProject, people]) => {
        setProject(loadedProject);
        setTeam(people);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setLoadError(errorText(failure, 'Could not load the project.'));
      });
    return () => controller.abort();
  }, [projectId, onSessionEnded]);

  async function save(allowDoubleBooking: boolean) {
    setBusy(true);
    setError(null);
    try {
      await createEvent(projectId, { ...eventRequest(draft, team ?? []), allowDoubleBooking });
      void navigate(`/projects/${projectId}`);
    } catch (failure) {
      setBusy(false);
      if (failure instanceof SessionEndedError) return onSessionEnded();
      const booked = doubleBookingOf(failure);
      if (booked) return setClashes(booked.clashes);
      setClashes(null);
      setError(errorText(failure, 'The event could not be saved.'));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = createEventRequestSchema.safeParse(eventRequest(draft, team ?? []));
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

  return (
    <section className="crm crm-event-form" aria-labelledby="event-form-heading">
      <nav aria-label="Breadcrumb" className="crm-crumbs">
        <Link to="/projects">Projects</Link> /{' '}
        <Link to={`/projects/${project.id}`}>{project.name}</Link> / Add event
      </nav>
      <header className="crm-header">
        <div>
          <h1 id="event-form-heading">Add event</h1>
          <p>Add the day, the place and who is shooting.</p>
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
          nameAutoFocus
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

        <fieldset className="crm-fieldset">
          <legend>Reminder</legend>
          <SelectField
            label="Send reminder"
            value={reminder}
            onChange={(next) => setReminder(next.target.value)}
            hint="Reminders are not sent yet. This choice is not saved."
          >
            <option value="week">1 week before, on WhatsApp and Gmail</option>
            <option value="3days">3 days before</option>
            <option value="off">Off</option>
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
            <ButtonLink variant="ghost" to={`/projects/${project.id}`}>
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
