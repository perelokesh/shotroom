import {
  createPhotographerRequestSchema,
  type CreatePhotographerRequest,
  type Photographer,
} from '@shotroom/shared';
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { SessionEndedError } from '../photos/api';
import { RequestError } from '../shares/api';
import { Button } from '../ui/Button';
import { DataTable } from '../ui/DataTable';
import { FormField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import { Switch } from '../ui/Switch';
import { errorText, fieldErrors, focusFirstInvalid } from './format';
import { createPhotographer, listTeam, updatePhotographer } from './teamApi';

const TEAM_FIELD_ERRORS = {
  name: 'Enter their full name, up to 120 characters.',
  phone: 'Use up to 40 characters for the phone number.',
  email: 'Enter an email address such as name@studio.com, or leave it empty.',
};

const OWNER_ONLY = 'Only the studio owner can change the team.';

/** The photographers and videographers the studio can put on an event. */
export function TeamPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [people, setPeople] = useState<Photographer[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const nameInput = useRef<HTMLFormElement>(null);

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
        <Button onClick={() => nameInput.current?.querySelector('input')?.focus()}>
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
                columns={[
                  { key: 'name', header: 'Name', cell: (person) => person.name },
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

        <AddPersonForm
          formRef={nameInput}
          onAdded={(person) => setPeople((current) => [person, ...(current ?? [])])}
          onFailure={show}
        />
      </div>
    </section>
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
  const [errors, setErrors] = useState<Partial<Record<keyof typeof TEAM_FIELD_ERRORS, string>>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const set = (field: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input: CreatePhotographerRequest = values;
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
