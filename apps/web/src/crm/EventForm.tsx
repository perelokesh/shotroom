import {
  EVENT_MAX_DAYS,
  createEventRequestSchema,
  type CreateEventRequest,
  type Photographer,
  type ProjectDetail,
} from '@shotroom/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { SessionEndedError } from '../photos/api';
import { Button, ButtonLink } from '../ui/Button';
import { ChipToggle } from '../ui/ChipToggle';
import { FormField, SelectField } from '../ui/FormField';
import { createEvent } from './eventsApi';
import { errorText, fieldErrors, focusFirstInvalid } from './format';
import { getProject } from './projectsApi';
import { listActiveTeam } from './teamApi';

const EVENT_FIELD_ERRORS = {
  name: 'Enter a name for the event, up to 120 characters.',
  date: 'Pick a date, or leave it empty.',
  startTime: 'Enter a time such as 16:30, or leave it empty.',
  days: `Enter a number of days from 1 to ${EVENT_MAX_DAYS}.`,
  location: 'Use up to 200 characters for the place.',
  photographers: 'Choose up to 20 photographers.',
};

/** Adds an event to a project: the day, the place, how long, and who is shooting. */
export function EventForm({ onSessionEnded }: { onSessionEnded: () => void }) {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [team, setTeam] = useState<Photographer[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [days, setDays] = useState('1');
  const [location, setLocation] = useState('');
  const [crew, setCrew] = useState<ReadonlySet<string>>(new Set());
  const [reminder, setReminder] = useState('week');
  const [errors, setErrors] = useState<Partial<Record<keyof typeof EVENT_FIELD_ERRORS, string>>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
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

  function toggle(id: string, on: boolean) {
    setCrew((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input: CreateEventRequest = {
      name,
      date: date || null,
      startTime,
      days: days.trim() === '' ? Number.NaN : Number(days),
      location,
      // In the order the team list shows them.
      photographers: (team ?? [])
        .filter((person) => crew.has(person.id))
        .map((person) => ({ photographerId: person.id })),
    };
    const checked = createEventRequestSchema.safeParse(input);
    if (!checked.success) {
      setErrors(fieldErrors(checked.error.issues, EVENT_FIELD_ERRORS));
      focusFirstInvalid(event.currentTarget as HTMLFormElement);
      return;
    }
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      await createEvent(projectId, input);
      void navigate(`/projects/${projectId}`);
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(errorText(failure, 'The event could not be saved.'));
      setBusy(false);
    }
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
        onSubmit={(formEvent) => void submit(formEvent)}
      >
        <fieldset className="crm-fieldset crm-grid-2">
          <legend>When and where</legend>
          <FormField
            className="full"
            label="Event name"
            value={name}
            onChange={(change) => setName(change.target.value)}
            error={errors.name}
            placeholder="Sangeet"
            required
            autoFocus
          />
          <FormField
            label="Date"
            type="date"
            value={date}
            onChange={(change) => setDate(change.target.value)}
            error={errors.date}
          />
          <FormField
            label="Start time"
            type="time"
            value={startTime}
            onChange={(change) => setStartTime(change.target.value)}
            error={errors.startTime}
          />
          <FormField
            label="Days"
            type="number"
            inputMode="numeric"
            min={1}
            max={EVENT_MAX_DAYS}
            value={days}
            onChange={(change) => setDays(change.target.value)}
            error={errors.days}
            hint="How many days in a row it runs, from the date."
          />
          <FormField
            className="full"
            label="Place"
            value={location}
            onChange={(change) => setLocation(change.target.value)}
            error={errors.location}
            placeholder="Jaipur, Rajasthan"
            hint="Shown to your team with the event."
          />
        </fieldset>

        <fieldset className="crm-fieldset" aria-describedby="crew-hint">
          <legend>Photographers</legend>
          {team.length === 0 ? (
            <p className="crm-note">
              No one on the team yet. <Link to="/team">Add people on the Team page</Link>, then come
              back.
            </p>
          ) : (
            <div className="crm-chips">
              {team.map((person) => (
                <ChipToggle
                  key={person.id}
                  pressed={crew.has(person.id)}
                  onChange={(on) => toggle(person.id, on)}
                >
                  {person.name}
                </ChipToggle>
              ))}
            </div>
          )}
          <p id="crew-hint" className="ui-field-hint">
            {crew.size === 0
              ? 'No one chosen yet. Clients do not see the crew.'
              : `${crew.size} chosen. Clients do not see the crew.`}
          </p>
          {errors.photographers && <p className="ui-field-error">{errors.photographers}</p>}
        </fieldset>

        <fieldset className="crm-fieldset">
          <legend>Reminder</legend>
          <SelectField
            label="Send reminder"
            value={reminder}
            onChange={(change) => setReminder(change.target.value)}
            hint="Reminders are not sent yet. This choice is not saved."
          >
            <option value="week">1 week before, on WhatsApp and Gmail</option>
            <option value="3days">3 days before</option>
            <option value="off">Off</option>
          </SelectField>
        </fieldset>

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
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save event'}
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
