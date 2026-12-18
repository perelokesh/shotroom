import {
  CONFLICT_MESSAGE,
  createProjectRequestSchema,
  formatRupees,
  planTotal,
  rupeesToPaise,
  type ClientDetail,
  type ClientSummary,
} from '@shotroom/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { onePage } from '../api/cursorList';
import { RequestError, newIdempotencyKey, versionConflictOf } from '../api/http';
import { useCursorList } from '../api/useCursorList';
import { SessionEndedError } from '../photos/api';
import { fetchClients } from '../shares/api';
import { Button } from '../ui/Button';
import { ChipToggle } from '../ui/ChipToggle';
import { FormPanel } from '../ui/FormPanel';
import { Sheet } from '../ui/Sheet';
import { DataTable } from '../ui/DataTable';
import { FormField, SelectField, TextAreaField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import { getClient, updateClient } from './clientsApi';
import {
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_TONES,
  errorText,
  formatCalendarDay,
} from './format';
import { InstalmentPlanEditor, instalmentRow, planOf, type InstalmentRow } from './InstalmentPlan';
import { createProject } from './projectsApi';

/**
 * The studio's clients: everyone a deal was confirmed with, or who gave their name in a gallery.
 * Opening one shows their projects and notes, and starts a new project for them.
 */
const CLIENT_VIEWS = {
  booked: 'Booked',
  visitors: 'Gallery visitors',
  all: 'Everyone',
} as const;
type ClientView = keyof typeof CLIENT_VIEWS;
const isView = (value: string | null): value is ClientView =>
  value !== null && value in CLIENT_VIEWS;
/** Booked means they have a project. Everyone else only gave their name in a gallery. */
const isBooked = (client: ClientSummary) => client.projects.length > 0;

export function ClientsPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const shown = params.get('show');
  const view: ClientView = isView(shown) ? shown : 'booked';
  const { items: clients, error } = useCursorList<ClientSummary>({
    key: 'clients',
    // The API sends every client in one answer.
    load: async (_cursor, signal) => onePage(await fetchClients(signal)),
    idOf: (client) => client.id,
    onSessionEnded,
    fallback: 'Could not load your clients.',
  });

  const rows =
    clients?.filter((client) =>
      view === 'all' ? true : view === 'booked' ? isBooked(client) : !isBooked(client),
    ) ?? null;

  return (
    <section className="crm" aria-labelledby="clients-heading">
      <header className="crm-header">
        <div>
          <h1 id="clients-heading">Clients</h1>
          <p>
            The people you booked. Guests who gave their name in a gallery are under Gallery
            visitors.
          </p>
        </div>
      </header>
      <div role="group" aria-label="Show" className="crm-chips crm-view-chips">
        {(Object.keys(CLIENT_VIEWS) as ClientView[]).map((key) => (
          <ChipToggle
            key={key}
            pressed={view === key}
            onChange={() => setParams(key === 'booked' ? {} : { show: key }, { replace: true })}
          >
            {CLIENT_VIEWS[key]}
            {clients && (
              <span className="crm-k">
                {' '}
                {key === 'all'
                  ? clients.length
                  : clients.filter((c) => isBooked(c) === (key === 'booked')).length}
              </span>
            )}
          </ChipToggle>
        ))}
      </div>
      <div className="crm-card table-card">
        {error && (
          <p role="alert" className="crm-error crm-empty">
            {error}
          </p>
        )}
        {clients === null && !error && <p className="crm-empty">Loading your clients…</p>}
        {rows?.length === 0 &&
          (view === 'visitors' ? (
            <p className="crm-empty">No gallery visitors without a booking.</p>
          ) : (
            <p className="crm-empty">
              No clients yet. <Link to="/enquiries">Confirm a deal on an enquiry</Link> or start a{' '}
              <Link to="/projects?new=1">new project</Link>.
            </p>
          ))}
        {rows && rows.length > 0 && (
          <DataTable
            caption="Clients"
            rows={rows}
            rowKey={(client) => client.id}
            rowLabel={(client) => `${client.name}, open`}
            onRowActivate={(client) => void navigate(`/clients/${client.id}`)}
            columns={[
              { key: 'name', header: 'Name', cell: (client) => client.name },
              { key: 'phone', header: 'Phone', cell: (client) => client.phone ?? '–' },
              {
                key: 'email',
                header: 'Email',
                phone: false,
                cell: (client) => client.email ?? '–',
              },
              {
                key: 'projects',
                header: 'Projects',
                cell: (client) =>
                  client.projects.length === 0
                    ? '–'
                    : client.projects.map((project) => project.name).join(', '),
              },
              { key: 'likes', header: 'Likes', cell: (client) => client.likes },
            ]}
          />
        )}
      </div>
    </section>
  );
}

/** One client: their details and notes (edited with the version read), and their projects. */
export function ClientPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const { clientId = '' } = useParams();
  const [client, setClient] = useState<ClientDetail | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Escape closes New project, wherever focus is on the page.
  useEffect(() => {
    if (!creating) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setCreating(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [creating]);

  useEffect(() => {
    const controller = new AbortController();
    getClient(clientId, controller.signal)
      .then(setClient)
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        if (failure instanceof RequestError && failure.status === 404) return setClient(null);
        setError(errorText(failure, 'Could not load the client.'));
      });
    return () => controller.abort();
  }, [clientId, onSessionEnded]);

  if (error) {
    return (
      <p role="alert" className="crm-error">
        {error}
      </p>
    );
  }
  if (client === undefined) return <p className="crm-k">Loading the client…</p>;
  if (client === null) {
    return (
      <section className="crm">
        <h1>Client not found</h1>
        <p>
          <Link to="/clients">See all clients</Link>
        </p>
      </section>
    );
  }

  return (
    <section className="crm" aria-labelledby="client-heading">
      <nav aria-label="Breadcrumb" className="crm-crumbs">
        <Link to="/clients">Clients</Link> / {client.name}
      </nav>
      <header className="crm-header">
        <div>
          <h1 id="client-heading">{client.name}</h1>
          <p>{[client.phone, client.email].filter(Boolean).join(' · ') || 'No phone or email'}</p>
        </div>
        {!creating && <Button onClick={() => setCreating(true)}>New project</Button>}
      </header>
      {creating && (
        <Sheet onClose={() => setCreating(false)}>
          <NewProjectForm
            client={client}
            onCancel={() => setCreating(false)}
            onSessionEnded={onSessionEnded}
          />
        </Sheet>
      )}
      <div className="crm-split">
        <div className="crm-wide">
          <div className="crm-card table-card">
            {client.projects.length === 0 ? (
              <p className="crm-empty">No projects yet.</p>
            ) : (
              <DataTable
                caption="Projects"
                rows={client.projects}
                rowKey={(project) => project.id}
                columns={[
                  {
                    key: 'name',
                    header: 'Project',
                    cell: (project) => <Link to={`/projects/${project.id}`}>{project.name}</Link>,
                  },
                  {
                    key: 'date',
                    header: 'Wedding',
                    cell: (project) =>
                      project.weddingDate ? formatCalendarDay(project.weddingDate) : '–',
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    cell: (project) => (
                      <StatusDot tone={PROJECT_STATUS_TONES[project.status]}>
                        {PROJECT_STATUS_LABELS[project.status]}
                      </StatusDot>
                    ),
                  },
                ]}
              />
            )}
          </div>
        </div>
        <ClientDetailsForm client={client} onSaved={setClient} onSessionEnded={onSessionEnded} />
      </div>
    </section>
  );
}

function ClientDetailsForm({
  client,
  onSaved,
  onSessionEnded,
}: {
  client: ClientDetail;
  onSaved: (client: ClientDetail) => void;
  onSessionEnded: () => void;
}) {
  const [values, setValues] = useState({
    name: client.name,
    phone: client.phone ?? '',
    email: client.email ?? '',
    notes: client.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (field: keyof typeof values) => (event: { target: { value: string } }) => {
    setSaved(false);
    setValues((current) => ({ ...current, [field]: event.target.value }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await updateClient(client.id, { version: client.version, ...values }));
      setSaved(true);
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      // What was typed stays; a stale version says to reload.
      setError(
        versionConflictOf(failure)
          ? CONFLICT_MESSAGE
          : errorText(failure, 'The client could not be saved.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="crm-card crm-side crm-form"
      aria-labelledby="client-details-heading"
      onSubmit={(event) => void submit(event)}
    >
      <h2 id="client-details-heading" className="crm-form-title">
        Details and notes
      </h2>
      <FormField label="Name" value={values.name} onChange={set('name')} required />
      <FormField label="Phone" type="tel" value={values.phone} onChange={set('phone')} />
      <FormField label="Email" type="email" value={values.email} onChange={set('email')} />
      <TextAreaField
        label="Notes"
        value={values.notes}
        onChange={set('notes')}
        hint="Only your studio sees these."
      />
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="crm-note">
          Saved.
        </p>
      )}
      <div className="crm-actions" style={{ justifyContent: 'flex-end' }}>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

const NEW_CLIENT = 'new';

/**
 * A project without an enquiry: a repeat client or a walk-in. With `client` it is for that client;
 * without, the studio chooses one of its clients or types a new one. Sent with an Idempotency-Key,
 * so a double tap makes one project.
 */
export function NewProjectForm({
  client,
  onCancel,
  onSessionEnded,
}: {
  client?: ClientDetail;
  onCancel: () => void;
  onSessionEnded: () => void;
}) {
  const navigate = useNavigate();
  const [clients, setClients] = useState<ClientSummary[] | null>(client ? [] : null);
  const [clientId, setClientId] = useState(client?.id ?? '');
  const [newClient, setNewClient] = useState({ name: '', phone: '', email: '' });
  const [name, setName] = useState(client ? `${client.name} wedding` : '');
  const [weddingDate, setWeddingDate] = useState('');
  const [total, setTotal] = useState('');
  const [key, setKey] = useState(newIdempotencyKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const totalPaise = total.trim() === '' ? 0 : rupeesToPaise(total);
  const typingNew = !client && clientId === NEW_CLIENT;
  // A total needs a plan that adds up to it (the API refuses one that does not).
  const [rows, setRows] = useState<InstalmentRow[]>(() => [instalmentRow()]);
  const needsPlan = !!totalPaise && totalPaise > 0;

  useEffect(() => {
    if (client) return;
    const controller = new AbortController();
    fetchClients(controller.signal)
      .then((all) => {
        setClients(all);
        if (all.length === 0) setClientId(NEW_CLIENT);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setClients([]);
        setClientId(NEW_CLIENT);
      });
    return () => controller.abort();
  }, [client, onSessionEnded]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const project = {
      name,
      weddingDate: weddingDate || null,
      totalPaise: totalPaise ?? Number.NaN,
    };
    const plan = needsPlan ? planOf(rows) : [];
    const instalments = plan ?? [];
    const input = typingNew
      ? { client: newClient, project, instalments }
      : { clientId: clientId || undefined, project, instalments };
    if (!typingNew && !clientId) return setError('Choose the client, or New client.');
    if (needsPlan && (plan === null || planTotal(plan) !== totalPaise)) {
      return setError(
        'Give each instalment a due day and an amount, adding up to the total. Split evenly shares it out.',
      );
    }
    if (!createProjectRequestSchema.safeParse(input).success) {
      return setError(
        typingNew
          ? "Enter the client's name (and a valid email if you give one), a project name, and the total in rupees such as 300000."
          : 'Enter a project name, and the total in rupees such as 300000.',
      );
    }
    setBusy(true);
    setError(null);
    try {
      const made = await createProject(input, key);
      void navigate(`/projects/${made.id}`);
    } catch (failure) {
      setBusy(false);
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setKey(newIdempotencyKey());
      setError(errorText(failure, 'The project could not be made.'));
    }
  }

  return (
    <FormPanel
      headingId="new-project-heading"
      title={client ? `New project for ${client.name}` : 'New project'}
      intro={client ? undefined : 'For a booking without an enquiry, such as a repeat client.'}
      onSubmit={(event) => void submit(event)}
      onCancel={onCancel}
      submitLabel="Make project"
      busy={busy}
      error={error}
    >
      {!client && (
        <SelectField
          className="full"
          label="Client"
          value={clientId}
          disabled={clients === null}
          onChange={(event) => {
            setClientId(event.target.value);
            const chosen = clients?.find((item) => item.id === event.target.value);
            if (chosen && name.trim() === '') setName(`${chosen.name} wedding`);
          }}
        >
          <option value="">{clients === null ? 'Loading your clients…' : 'Choose…'}</option>
          <option value={NEW_CLIENT}>New client</option>
          {clients?.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.phone ? ` · ${item.phone}` : ''}
            </option>
          ))}
        </SelectField>
      )}
      {typingNew && (
        <>
          <FormField
            className="full"
            label="Client name"
            value={newClient.name}
            onChange={(event) => {
              const value = event.target.value;
              setNewClient((current) => ({ ...current, name: value }));
            }}
            autoComplete="off"
            required
          />
          <FormField
            label="Phone"
            type="tel"
            value={newClient.phone}
            onChange={(event) => {
              const value = event.target.value;
              setNewClient((current) => ({ ...current, phone: value }));
            }}
            autoComplete="off"
          />
          <FormField
            label="Email"
            type="email"
            value={newClient.email}
            onChange={(event) => {
              const value = event.target.value;
              setNewClient((current) => ({ ...current, email: value }));
            }}
            autoComplete="off"
          />
        </>
      )}
      <FormField
        className="full"
        label="Project name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Ananya and Rohan's wedding"
        required
        autoFocus={!!client}
      />
      <FormField
        label="Wedding date"
        type="date"
        value={weddingDate}
        onChange={(event) => setWeddingDate(event.target.value)}
      />
      <FormField
        label="Total (₹)"
        inputMode="decimal"
        value={total}
        onChange={(event) => setTotal(event.target.value)}
        hint={
          totalPaise
            ? `${formatRupees(totalPaise)} in all.`
            : 'Leave empty to set it later on Payments.'
        }
      />
      {needsPlan && (
        <div className="full">
          <InstalmentPlanEditor rows={rows} onChange={setRows} totalPaise={totalPaise} />
        </div>
      )}
    </FormPanel>
  );
}
