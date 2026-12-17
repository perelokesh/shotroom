import {
  PHOTOGRAPHER_PROFESSIONS,
  createPhotographerRequestSchema,
  type CreatePhotographerRequest,
  type Photographer,
  type PhotographerEvent,
  type PhotographerProfession,
} from '@shotroom/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Link } from 'react-router';
import { RequestError } from '../api/http';
import { SessionEndedError } from '../photos/api';
import { Button } from '../ui/Button';
import { Chip, ChipToggle } from '../ui/ChipToggle';
import { DataTable } from '../ui/DataTable';
import { FormField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import { Switch } from '../ui/Switch';
import {
  PROFESSION_LABELS,
  errorText,
  fieldErrors,
  focusFirstInvalid,
  formatCalendarDay,
  formatEventDays,
} from './format';
import {
  createPhotographer,
  listPhotographerEvents,
  listTeam,
  updatePhotographer,
} from './teamApi';

const TEAM_FIELD_ERRORS = {
  name: 'Enter their full name, up to 120 characters.',
  phone: 'Use up to 40 characters for the phone number.',
  email: 'Enter an email address such as name@studio.com, or leave it empty.',
  professions: 'Choose each thing they do once.',
};

/** "Photographer, Drone", or a dash for someone with none chosen. */
const professionsText = (person: Photographer) =>
  person.professions.length > 0
    ? person.professions.map((value) => PROFESSION_LABELS[value]).join(', ')
    : '–';

const OWNER_ONLY = 'Only the studio owner can change the team.';

/**
 * The photographers and videographers the studio can put on an event. Opening someone shows their
 * coming events, and where they are on two at once.
 */
export function TeamPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [people, setPeople] = useState<Photographer[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The person open in the side panel; null shows the "Add a person" form there.
  const [openId, setOpenId] = useState<string | null>(null);
  const nameInput = useRef<HTMLFormElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    setOpenId(null);
    opener.current?.focus();
    opener.current = null;
  }, []);

  // Escape closes the person's panel, wherever focus is on the page.
  useEffect(() => {
    if (!openId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, close]);

  function openPerson(person: Photographer) {
    if (!openId) opener.current = document.activeElement as HTMLElement | null;
    setOpenId(person.id);
  }

  function show(failure: unknown, fallback: string) {
    if (failure instanceof SessionEndedError) return onSessionEnded();
    if (failure instanceof RequestError && failure.status === 403) return setError(OWNER_ONLY);
    setError(errorText(failure, fallback));
  }

  useEffect(() => {
    const controller = new AbortController();
    listTeam({ signal: controller.signal })
      .then((page) => {
        setPeople(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(errorText(failure, 'Could not load your team.'));
      });
    return () => controller.abort();
  }, [onSessionEnded]);

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await listTeam({ cursor: nextCursor });
      setPeople((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      show(failure, 'Could not load more of your team.');
    }
  }

  async function setActive(person: Photographer, active: boolean) {
    setBusyId(person.id);
    setError(null);
    try {
      const changed = await updatePhotographer(person.id, { active });
      setPeople((current) =>
        (current ?? []).map((item) => (item.id === changed.id ? changed : item)),
      );
    } catch (failure) {
      show(failure, `${person.name} could not be changed.`);
    } finally {
      setBusyId(null);
    }
  }

  const active = people?.filter((person) => person.active).length;
  const open = openId ? people?.find((person) => person.id === openId) : undefined;

  return (
    <section className="crm" aria-labelledby="team-heading">
      <header className="crm-header">
        <div>
          <h1 id="team-heading">Team</h1>
          <p>
            Photographers and videographers you can add to an event.
            {active !== undefined && ` ${active} active.`}
          </p>
        </div>
        <Button
          onClick={() => {
            setOpenId(null);
            // After the form is back in the panel.
            setTimeout(() => nameInput.current?.querySelector('input')?.focus());
          }}
        >
          Add person
        </Button>
      </header>

      {error && (
        <p role="alert" className="crm-error" style={{ marginBottom: 'var(--space-4)' }}>
          {error}
        </p>
      )}

      <div className="crm-split">
        <div className="crm-wide">
          <div className="crm-card table-card">
            {people === null && !error && <p className="crm-empty">Loading your team…</p>}
            {people?.length === 0 && (
              <p className="crm-empty">No one yet. Add the first person with the form.</p>
            )}
            {people && people.length > 0 && (
              <DataTable
                caption="Team"
                rows={people}
                rowKey={(person) => person.id}
                selectedKey={openId}
                rowLabel={(person) => `${person.name}, show events`}
                onRowActivate={openPerson}
                columns={[
                  { key: 'name', header: 'Name', cell: (person) => person.name },
                  { key: 'role', header: 'Role', cell: professionsText },
                  {
                    key: 'phone',
                    header: 'Phone',
                    cell: (person) =>
                      person.phone ? (
                        <span className="nowrap">{person.phone}</span>
                      ) : (
                        <span className="crm-k">–</span>
                      ),
                  },
                  {
                    key: 'email',
                    header: 'Email',
                    cell: (person) => person.email ?? <span className="crm-k">–</span>,
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    cell: (person) =>
                      person.active ? (
                        <StatusDot tone="booked">Active</StatusDot>
                      ) : (
                        <StatusDot tone="muted">Deactivated</StatusDot>
                      ),
                  },
                  {
                    key: 'active',
                    header: 'Can be booked',
                    cell: (person) => (
                      <Switch
                        checked={person.active}
                        label={`${person.name} can be booked`}
                        disabled={busyId === person.id}
                        onChange={(on) => void setActive(person, on)}
                      />
                    ),
                  },
                ]}
              />
            )}
          </div>
          {nextCursor && (
            <div>
              <Button variant="ghost" onClick={() => void loadMore()}>
                Show more people
              </Button>
            </div>
          )}
          <p className="crm-note">
            Turning someone off keeps them on past events, but they can no longer be added to new
            ones.
          </p>
        </div>

        {open ? (
          <PersonPanel
            key={open.id}
            person={open}
            busy={busyId === open.id}
            onClose={close}
            onSetActive={(on) => void setActive(open, on)}
            onSessionEnded={onSessionEnded}
          />
        ) : (
          <AddPersonForm
            formRef={nameInput}
            onAdded={(person) => setPeople((current) => [person, ...(current ?? [])])}
            onFailure={show}
          />
        )}
      </div>
    </section>
  );
}

/** Someone on the team: what they do, how to reach them, and their coming events with any clash. */
function PersonPanel({
  person,
  busy,
  onClose,
  onSetActive,
  onSessionEnded,
}: {
  person: Photographer;
  busy: boolean;
  onClose: () => void;
  onSetActive: (active: boolean) => void;
  onSessionEnded: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [events, setEvents] = useState<PhotographerEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    const controller = new AbortController();
    listPhotographerEvents(person.id, controller.signal)
      .then(setEvents)
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(errorText(failure, "Could not load this person's events."));
      });
    return () => controller.abort();
  }, [person.id, onSessionEnded]);

  const clashing = events?.filter((event) => event.clashesWith.length > 0).length ?? 0;

  return (
    <aside className="crm-card crm-side" aria-labelledby="person-heading">
      <div className="crm-panel-top">
        {person.active ? (
          <StatusDot tone="booked">Active</StatusDot>
        ) : (
          <StatusDot tone="muted">Deactivated</StatusDot>
        )}
        <button type="button" className="crm-close" onClick={onClose}>
          Close <span className="visually-hidden">{person.name}</span>
          <span aria-hidden="true">(Esc)</span>
        </button>
      </div>
      <h2 id="person-heading" ref={heading} tabIndex={-1}>
        {person.name}
      </h2>
      {person.professions.length > 0 && (
        <ul
          className="crm-chips"
          aria-label="What they do"
          style={{ marginBottom: 'var(--space-3)' }}
        >
          {person.professions.map((value) => (
            <li key={value}>
              <Chip>{PROFESSION_LABELS[value]}</Chip>
            </li>
          ))}
        </ul>
      )}
      <dl className="crm-facts">
        <dt>Phone</dt>
        <dd>{person.phone ?? '–'}</dd>
        <dt>Email</dt>
        <dd>{person.email ?? '–'}</dd>
      </dl>

      <h3 className="crm-subhead">Coming events</h3>
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {events === null && !error && <p className="crm-k">Loading their events…</p>}
      {events?.length === 0 && <p className="crm-k">Not on any event from today on.</p>}
      {events && events.length > 0 && (
        <>
          <p className="crm-k">
            {clashing === 0
              ? `${events.length} coming, no clashes.`
              : `${events.length} coming. ${clashing} share a day with another of their events.`}
          </p>
          <ul className="crm-person-events">
            {events.map((event) => (
              <li key={event.id} className={event.clashesWith.length > 0 ? 'clash' : undefined}>
                <Link className="text-link" to={`/projects/${event.project.id}/events/${event.id}`}>
                  {event.name}
                </Link>
                <span className="crm-k">
                  {event.project.name} ·{' '}
                  {event.date ? formatEventDays(event.date, event.days) : 'No date yet'}
                  {event.role ? ` · ${event.role}` : ''}
                </span>
                {event.clashesWith.length > 0 && (
                  <StatusDot tone="alert">
                    Clashes with{' '}
                    {event.clashesWith
                      .map((other) => `${other.name} (${other.projectName})`)
                      .join(', ')}
                  </StatusDot>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="crm-actions" style={{ marginTop: 'var(--space-5)' }}>
        <Button variant="ghost" disabled={busy} onClick={() => onSetActive(!person.active)}>
          {person.active ? 'Deactivate' : 'Put back on the team'}
        </Button>
      </div>
      <p className="crm-note">
        {person.active
          ? `Deactivating keeps ${person.name} on past and booked events, but they can no longer be added to new ones.`
          : `Added ${formatCalendarDay(person.createdAt.slice(0, 10))}. Put them back to book them again.`}
      </p>
    </aside>
  );
}

const EMPTY = { name: '', phone: '', email: '' };

function AddPersonForm({
  formRef,
  onAdded,
  onFailure,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  onAdded: (person: Photographer) => void;
  onFailure: (failure: unknown, fallback: string) => void;
}) {
  const [values, setValues] = useState(EMPTY);
  const [professions, setProfessions] = useState<readonly PhotographerProfession[]>([]);
  const [errors, setErrors] = useState<Partial<Record<keyof typeof TEAM_FIELD_ERRORS, string>>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const set = (field: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    // In the order the chips show them.
    const input: CreatePhotographerRequest = {
      ...values,
      professions: PHOTOGRAPHER_PROFESSIONS.filter((value) => professions.includes(value)),
    };
    const checked = createPhotographerRequestSchema.safeParse(input);
    if (!checked.success) {
      setErrors(fieldErrors(checked.error.issues, TEAM_FIELD_ERRORS));
      focusFirstInvalid(event.currentTarget as HTMLFormElement);
      setSaved(null);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const person = await createPhotographer(input);
      onAdded(person);
      setValues(EMPTY);
      setProfessions([]);
      setSaved(`${person.name} is on the team.`);
    } catch (failure) {
      onFailure(failure, 'The person could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      ref={formRef}
      className="crm-card crm-side crm-form"
      aria-labelledby="add-person-heading"
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <h2 id="add-person-heading" className="crm-form-title">
        Add a person
      </h2>
      <FormField
        label="Full name"
        value={values.name}
        onChange={set('name')}
        error={errors.name}
        placeholder="Priya Rao"
        autoComplete="off"
        required
      />
      <FormField
        label="Phone (WhatsApp)"
        type="tel"
        value={values.phone}
        onChange={set('phone')}
        error={errors.phone}
        placeholder="+91"
        autoComplete="off"
      />
      <FormField
        label="Email"
        type="email"
        value={values.email}
        onChange={set('email')}
        error={errors.email}
        placeholder="name@studio.com"
        autoComplete="off"
      />
      <fieldset className="crm-fieldset" aria-describedby="professions-hint">
        <legend>What they do</legend>
        <div className="crm-chips">
          {PHOTOGRAPHER_PROFESSIONS.map((value) => (
            <ChipToggle
              key={value}
              pressed={professions.includes(value)}
              onChange={(on) =>
                setProfessions((current) =>
                  on ? [...current, value] : current.filter((item) => item !== value),
                )
              }
            >
              {PROFESSION_LABELS[value]}
            </ChipToggle>
          ))}
        </div>
        <p id="professions-hint" className="ui-field-hint">
          Choose all that apply. It fills in their role when you add them to an event.
        </p>
        {errors.professions && <p className="ui-field-error">{errors.professions}</p>}
      </fieldset>
      <p className="crm-note">
        They do not see client details beyond their own event. Notifications to the team come in a
        later update.
      </p>
      {saved && (
        <p role="status" className="crm-note">
          {saved}
        </p>
      )}
      <div className="crm-actions" style={{ justifyContent: 'flex-end' }}>
        <Button
          variant="ghost"
          onClick={() => {
            setValues(EMPTY);
            setProfessions([]);
            setErrors({});
            setSaved(null);
          }}
        >
          Clear
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save person'}
        </Button>
      </div>
    </form>
  );
}
