import {
  PHOTOGRAPHER_PROFESSIONS,
  createPhotographerRequestSchema,
  type CreatePhotographerRequest,
  type Photographer,
  type PhotographerEvent,
  type PhotographerProfession,
} from '@shotroom/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { RequestError, versionConflictOf } from '../api/http';
import { SessionEndedError } from '../photos/api';
import { Button } from '../ui/Button';
import { ChipToggle } from '../ui/ChipToggle';
import { DataTable } from '../ui/DataTable';
import { FormField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import { FormPanel } from '../ui/FormPanel';
import { Sheet } from '../ui/Sheet';
import {
  EVENT_ROLE_LABELS,
  PROFESSION_LABELS,
  errorText,
  fieldErrors,
  focusFirstInvalid,
  formatCalendarDay,
  formatEventRange,
} from './format';
import {
  createPhotographer,
  listPhotographerClashes,
  listPhotographerEvents,
  listTeam,
  listWholeTeam,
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
 * The photographers and videographers the studio can put on an event. A row opens the person's page
 * (their events, clashes and Deactivate). Only the owner adds people or changes them.
 */
export function TeamPage({
  onSessionEnded,
  isOwner,
}: {
  onSessionEnded: () => void;
  isOwner: boolean;
}) {
  const navigate = useNavigate();
  const [people, setPeople] = useState<Photographer[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    setAdding(false);
    opener.current?.focus();
    opener.current = null;
  }, []);

  // Escape closes the Add a person sheet, wherever focus is on the page.
  useEffect(() => {
    if (!adding) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [adding, close]);

  /** The sentence for a failed save, shown in the form. */
  function failed(failure: unknown, fallback: string): string {
    if (failure instanceof SessionEndedError) onSessionEnded();
    if (failure instanceof RequestError && failure.status === 403) return OWNER_ONLY;
    return errorText(failure, fallback);
  }

  function show(failure: unknown, fallback: string) {
    if (failure instanceof SessionEndedError) return onSessionEnded();
    setError(failed(failure, fallback));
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

  const active = people?.filter((person) => person.active).length;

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
        {isOwner && (
          <Button
            onClick={() => {
              opener.current = document.activeElement as HTMLElement | null;
              setAdding(true);
            }}
          >
            Add person
          </Button>
        )}
      </header>

      {!isOwner && <p className="crm-note crm-owner-note">{OWNER_ONLY}</p>}
      {error && (
        <p role="alert" className="crm-error" style={{ marginBottom: 'var(--space-4)' }}>
          {error}
        </p>
      )}

      {adding && (
        <Sheet onClose={close}>
          <PersonForm
            onClose={close}
            onSaved={(person) => setPeople((current) => [person, ...(current ?? [])])}
            onFailure={failed}
          />
        </Sheet>
      )}

      <div className="crm-split">
        <div className="crm-wide">
          <div className="crm-card table-card">
            {people === null && !error && <p className="crm-empty">Loading your team…</p>}
            {people?.length === 0 && (
              <p className="crm-empty">
                {isOwner ? 'No one yet. Add the first person.' : 'No one on the team yet.'}
              </p>
            )}
            {people && people.length > 0 && (
              <DataTable
                caption="Team"
                rows={people}
                rowKey={(person) => person.id}
                rowLabel={(person) => `Open ${person.name}`}
                onRowActivate={(person) => void navigate(`/team/${person.id}`)}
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
                    phone: false,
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
        </div>
      </div>
    </section>
  );
}

const EMPTY = { name: '', phone: '', email: '' };

/**
 * Adds a person to the team, or (with `person`) corrects their name, phone, email and what they
 * do, with the version read. After an add the form clears for the next person.
 */
function PersonForm({
  person,
  onClose,
  onSaved,
  onFailure,
}: {
  person?: Photographer;
  onClose: () => void;
  onSaved: (person: Photographer) => void;
  /** Says what went wrong; for an edit, a stale version shows the person as they are now. */
  onFailure: (failure: unknown, fallback: string) => string;
}) {
  const [values, setValues] = useState(() =>
    person ? { name: person.name, phone: person.phone ?? '', email: person.email ?? '' } : EMPTY,
  );
  const [professions, setProfessions] = useState<readonly PhotographerProfession[]>(
    person?.professions ?? [],
  );
  const [errors, setErrors] = useState<Partial<Record<keyof typeof TEAM_FIELD_ERRORS, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => formRef.current?.querySelector('input')?.focus(), []);

  const set = (field: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // In the order the chips show them.
    const input: CreatePhotographerRequest = {
      ...values,
      professions: PHOTOGRAPHER_PROFESSIONS.filter((value) => professions.includes(value)),
    };
    const checked = createPhotographerRequestSchema.safeParse(input);
    if (!checked.success) {
      setErrors(fieldErrors(checked.error.issues, TEAM_FIELD_ERRORS));
      focusFirstInvalid(form);
      setSaved(null);
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      if (person) {
        onSaved(await updatePhotographer(person.id, { ...input, version: person.version }));
        return;
      }
      const made = await createPhotographer(input);
      onSaved(made);
      setValues(EMPTY);
      setProfessions([]);
      setSaved(`${made.name} is on the team. Add the next person, or close.`);
      form.querySelector('input')?.focus();
    } catch (failure) {
      setSaved(null);
      setError(
        onFailure(
          failure,
          person ? `${person.name} could not be saved.` : 'The person could not be saved.',
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormPanel
      formRef={formRef}
      headingId="person-form-heading"
      title={person ? `Edit ${person.name}` : 'Add a person'}
      onSubmit={(event) => void submit(event)}
      onCancel={onClose}
      submitLabel={person ? 'Save changes' : 'Save person'}
      busy={busy}
      error={error}
      status={saved}
      footerNote="They do not see client details beyond their own event. Notifications to the team come in a later update."
    >
      <FormField
        className="full"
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
      <fieldset className="crm-fieldset full" aria-describedby="professions-hint">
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
    </FormPanel>
  );
}

/**
 * One person on the team, as a page of its own (/team/:id): what they do, their coming events, and
 * each pair of those that share a day.
 */
export function TeamPersonPage({
  onSessionEnded,
  isOwner,
}: {
  onSessionEnded: () => void;
  isOwner: boolean;
}) {
  const { personId = '' } = useParams();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setEditing(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [editing]);

  /** The sentence for a failed edit. A stale version shows the person as they are now. */
  function editFailed(failure: unknown, fallback: string): string {
    if (failure instanceof SessionEndedError) onSessionEnded();
    if (failure instanceof RequestError && failure.status === 403) return OWNER_ONLY;
    const latest = (versionConflictOf(failure)?.current as { photographer?: Photographer } | null)
      ?.photographer;
    if (latest) setPerson(latest);
    return errorText(failure, fallback);
  }
  const [person, setPerson] = useState<Photographer | null | undefined>(undefined);
  const [events, setEvents] = useState<PhotographerEvent[] | null>(null);
  const [clashes, setClashes] = useState<Awaited<
    ReturnType<typeof listPhotographerClashes>
  > | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      listWholeTeam(controller.signal),
      listPhotographerEvents(personId, controller.signal),
      listPhotographerClashes(personId, controller.signal),
    ])
      .then(([people, theirEvents, theirClashes]) => {
        setPerson(people.find((item) => item.id === personId) ?? null);
        setEvents(theirEvents);
        setClashes(theirClashes);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        if (failure instanceof RequestError && failure.status === 404) return setPerson(null);
        setError(errorText(failure, 'Could not load this person.'));
      });
    return () => controller.abort();
  }, [personId, onSessionEnded]);

  async function setActive(current: Photographer, active: boolean) {
    setBusy(true);
    setActionError(null);
    try {
      setPerson(await updatePhotographer(current.id, { version: current.version, active }));
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      if (failure instanceof RequestError && failure.status === 403) {
        return setActionError(OWNER_ONLY);
      }
      // Someone else changed this person first: show them as they are now, and say so.
      const conflict = versionConflictOf(failure);
      const latest = (conflict?.current as { photographer?: Photographer } | null)?.photographer;
      if (latest) setPerson(latest);
      setActionError(errorText(failure, `${current.name} could not be changed.`));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <p role="alert" className="crm-error">
        {error}
      </p>
    );
  }
  if (person === undefined) return <p className="crm-k">Loading…</p>;
  if (person === null) {
    return (
      <section className="crm">
        <h1>Not on your team</h1>
        <p>
          <Link to="/team">Back to the team</Link>
        </p>
      </section>
    );
  }

  return (
    <section className="crm" aria-labelledby="person-page-heading">
      <nav aria-label="Breadcrumb" className="crm-crumbs">
        <Link to="/team">Team</Link> / {person.name}
      </nav>
      <header className="crm-header">
        <div>
          <h1 id="person-page-heading">{person.name}</h1>
          <p>
            {professionsText(person)}
            {' · '}
            {person.active ? (
              <StatusDot tone="booked">Active</StatusDot>
            ) : (
              <StatusDot tone="muted">Deactivated</StatusDot>
            )}
          </p>
        </div>
        {isOwner && (
          <div className="crm-actions">
            <Button
              onClick={() => {
                setSaved(false);
                setEditing(true);
              }}
            >
              Edit details
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void setActive(person, !person.active)}
            >
              {person.active ? 'Deactivate' : 'Put back on the team'}
            </Button>
          </div>
        )}
      </header>
      {editing && (
        <Sheet onClose={() => setEditing(false)}>
          <PersonForm
            key={person.version}
            person={person}
            onClose={() => setEditing(false)}
            onSaved={(changed) => {
              setPerson(changed);
              setEditing(false);
              setSaved(true);
            }}
            onFailure={editFailed}
          />
        </Sheet>
      )}
      {saved && (
        <p role="status" className="crm-note" style={{ marginBottom: 'var(--space-4)' }}>
          Saved.
        </p>
      )}
      {actionError && (
        <p role="alert" className="crm-error" style={{ marginBottom: 'var(--space-4)' }}>
          {actionError}
        </p>
      )}
      <dl className="crm-facts crm-card" style={{ marginBottom: 'var(--space-5)' }}>
        <dt>Phone</dt>
        <dd>{person.phone ?? '–'}</dd>
        <dt>Email</dt>
        <dd>{person.email ?? '–'}</dd>
        <dt>On the team since</dt>
        <dd>{formatCalendarDay(person.createdAt.slice(0, 10))}</dd>
      </dl>
      <p className="crm-note" style={{ marginBottom: 'var(--space-5)' }}>
        {person.active
          ? `Deactivating keeps ${person.name} on past and booked events, but they can no longer be added to new ones.`
          : 'Put them back on the team to add them to new events again.'}
      </p>
      <div className="crm-split">
        <div className="crm-card crm-wide">
          <h2 className="crm-k crm-card-title">Coming events</h2>
          {events?.length === 0 && <p className="crm-k">Not on any event from today on.</p>}
          {events && events.length > 0 && (
            <ul className="crm-person-events">
              {events.map((event) => (
                <li key={event.id} className={event.clashesWith.length > 0 ? 'clash' : undefined}>
                  <Link
                    className="text-link"
                    to={`/projects/${event.project.id}/events/${event.id}`}
                  >
                    {event.name}
                  </Link>
                  <span className="crm-k">
                    {event.project.name} · {formatEventRange(event)}
                    {event.role ? ` · ${EVENT_ROLE_LABELS[event.role]}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <section className="crm-card crm-side" aria-labelledby="clashes-heading">
          <h2 id="clashes-heading" className="crm-k crm-card-title">
            Clashes
          </h2>
          {clashes?.length === 0 && <p className="crm-k">No two events share a day.</p>}
          {clashes && clashes.length > 0 && (
            <ul className="crm-person-events">
              {clashes.map((clash) => (
                <li key={`${clash.event.id}-${clash.with.id}`} className="clash">
                  <StatusDot tone="alert">
                    {clash.event.name} ({clash.event.project.name}) and {clash.with.name} (
                    {clash.with.project.name})
                  </StatusDot>
                  <span className="crm-k">
                    {formatEventRange(clash.event)} and {formatEventRange(clash.with)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
