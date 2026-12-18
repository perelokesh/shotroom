// "Confirm deal": the enquiry becomes a client, a project with its total, delivery day and instalment
// plan, and its first event with the team, in one call to the convert endpoint. Nothing is saved
// until the studio confirms, a refusal saves nothing, and the call carries an Idempotency-Key so a
// double click or a retry books it once.
import {
  convertEnquiryRequestSchema,
  defaultProjectNameOf,
  formatRupees,
  rupeesToPaise,
  type ConvertEnquiryRequest,
  type Enquiry,
  type EventClash,
  type Photographer,
} from '@shotroom/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { RequestError, newIdempotencyKey } from '../api/http';
import { SessionEndedError } from '../photos/api';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';
import { convertEnquiry, getEnquiry } from './enquiriesApi';
import {
  CrewPicker,
  DoubleBookingWarning,
  EVENT_FIELD_ERRORS,
  EventFieldset,
  crewRequest,
  eventRequest,
  useEventDraft,
  type EventFieldErrors,
} from './EventFields';
import { doubleBookingOf } from './eventsApi';
import { errorText, fieldErrors, focusFirstInvalid } from './format';
import { InstalmentPlanEditor, instalmentRow, planOf, type InstalmentRow } from './InstalmentPlan';
import { listActiveTeam } from './teamApi';

const CLIENT_FIELD_ERRORS = {
  name: "Enter the client's name, up to 120 characters.",
  email: 'Enter an email address such as name@example.com, or leave it empty.',
  phone: 'Use up to 40 characters for the phone number.',
};
const PROJECT_FIELD_ERRORS = {
  name: 'Enter a project name, up to 120 characters.',
  totalPaise: 'Enter the total in rupees, such as 300000.',
  deliveryDueDate: 'Pick the day the photos are due, or leave it empty.',
};
const PLAN_ERROR = 'Give each instalment a due day and an amount; together they make the total.';

const CREW_ID = 'deal-crew';

type Issues = readonly { path: readonly PropertyKey[] }[];
/** The issues under one part of the request ("client", "firstEvent"), with that part taken off. */
const under = (issues: Issues, part: string) =>
  issues.filter((issue) => issue.path[0] === part).map((issue) => ({ path: issue.path.slice(1) }));

export function ConfirmDealForm({
  enquiry,
  onCancel,
  onConfirmed,
  onSessionEnded,
}: {
  enquiry: Enquiry;
  onCancel: () => void;
  onConfirmed: (projectId: string) => void;
  onSessionEnded: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [team, setTeam] = useState<Photographer[] | null>(null);
  const [client, setClient] = useState({
    name: enquiry.name,
    email: enquiry.email ?? '',
    phone: enquiry.phone ?? '',
  });
  const [projectName, setProjectName] = useState(defaultProjectNameOf(enquiry));
  const [total, setTotal] = useState(
    enquiry.quoteAmountPaise === null ? '' : String(enquiry.quoteAmountPaise / 100),
  );
  const [deliveryDueDate, setDeliveryDueDate] = useState('');
  const [rows, setRows] = useState<InstalmentRow[]>([]);
  const [event, changeEvent] = useEventDraft({
    name: enquiry.eventType ?? '',
    dateFrom: enquiry.eventDate ?? '',
    venue: enquiry.location ?? '',
  });
  const [errors, setErrors] = useState<{
    client: Partial<Record<keyof typeof CLIENT_FIELD_ERRORS, string>>;
    project: Partial<Record<keyof typeof PROJECT_FIELD_ERRORS, string>>;
    event: EventFieldErrors;
    plan?: string;
  }>({ client: {}, project: {}, event: {} });
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<EventClash[] | null>(null);
  const [busy, setBusy] = useState(false);
  // One key for this form. A refusal is kept against its key, so a changed form gets a new one.
  const [key, setKey] = useState(newIdempotencyKey);
  const totalPaise = total.trim() === '' ? 0 : rupeesToPaise(total);

  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    const controller = new AbortController();
    listActiveTeam(controller.signal)
      .then(setTeam)
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(errorText(failure, 'Could not load your team.'));
        setTeam([]);
      });
    return () => controller.abort();
  }, [onSessionEnded]);

  // An event with no name and no team is left out: the deal can be confirmed before the dates.
  const hasEvent = event.name.trim() !== '' || event.crew.size > 0 || event.dateFrom !== '';

  const request = (): ConvertEnquiryRequest => ({
    client,
    project: {
      name: projectName,
      totalPaise: totalPaise ?? Number.NaN,
      deliveryDueDate: deliveryDueDate || null,
    },
    ...(hasEvent
      ? { firstEvent: eventRequest(event, []), team: crewRequest(event.crew, team ?? []) }
      : {}),
    instalments: planOf(rows) ?? [],
  });

  async function save(acknowledgeClash: boolean) {
    setBusy(true);
    setError(null);
    try {
      const { project } = await convertEnquiry(enquiry.id, { ...request(), acknowledgeClash }, key);
      onConfirmed(project.id);
    } catch (failure) {
      setBusy(false);
      if (failure instanceof SessionEndedError) return onSessionEnded();
      if (failure instanceof RequestError) setKey(newIdempotencyKey());
      const booked = doubleBookingOf(failure);
      if (booked) return setClashes(booked.clashes);
      setClashes(null);
      setError(errorText(failure, 'The deal could not be confirmed.'));
    }
  }

  function submit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const plan = planOf(rows);
    const checked = convertEnquiryRequestSchema.safeParse(request());
    const planWrong =
      plan === null ||
      (plan.length > 0 && plan.reduce((sum, item) => sum + item.amountPaise, 0) !== totalPaise);
    if (!checked.success || planWrong) {
      const issues = checked.success ? [] : checked.error.issues;
      setErrors({
        client: fieldErrors(under(issues, 'client'), CLIENT_FIELD_ERRORS),
        project: fieldErrors(under(issues, 'project'), PROJECT_FIELD_ERRORS),
        event: fieldErrors(under(issues, 'firstEvent'), EVENT_FIELD_ERRORS),
        plan: planWrong ? PLAN_ERROR : undefined,
      });
      if (!checked.success) focusFirstInvalid(formEvent.currentTarget);
      return;
    }
    setErrors({ client: {}, project: {}, event: {} });
    void save(false);
  }

  const touched = () => setClashes(null);

  return (
    <form
      className="crm-card crm-form"
      aria-labelledby="confirm-deal-heading"
      noValidate
      onSubmit={submit}
    >
      <h2 id="confirm-deal-heading" ref={heading} tabIndex={-1} className="crm-form-title">
        {enquiry.name}
      </h2>
      <p className="crm-k">Nothing is saved until you confirm.</p>

      <fieldset className="crm-fieldset">
        <legend>Client</legend>
        <FormField
          label="Name"
          value={client.name}
          onChange={(change) => setClient({ ...client, name: change.target.value })}
          error={errors.client.name}
          required
        />
        <FormField
          label="Email"
          type="email"
          value={client.email}
          onChange={(change) => setClient({ ...client, email: change.target.value })}
          error={errors.client.email}
          hint="A client of yours with this email is reused as they are."
        />
        <FormField
          label="Phone"
          type="tel"
          value={client.phone}
          onChange={(change) => setClient({ ...client, phone: change.target.value })}
          error={errors.client.phone}
        />
      </fieldset>

      <fieldset className="crm-fieldset">
        <legend>Project</legend>
        <FormField
          label="Project name"
          value={projectName}
          onChange={(change) => setProjectName(change.target.value)}
          error={errors.project.name}
          required
        />
        <FormField
          label="Total (₹)"
          inputMode="decimal"
          value={total}
          onChange={(change) => setTotal(change.target.value)}
          error={errors.project.totalPaise}
          hint={totalPaise ? `${formatRupees(totalPaise)} in all.` : 'What the client pays in all.'}
        />
        <FormField
          label="Photos due"
          type="date"
          value={deliveryDueDate}
          onChange={(change) => setDeliveryDueDate(change.target.value)}
          error={errors.project.deliveryDueDate}
          hint="The day you promise the photos. Home lists it once it passes."
        />
      </fieldset>

      <InstalmentPlanEditor
        rows={rows}
        onChange={(next) => {
          setRows(next);
          setErrors((current) => ({ ...current, plan: undefined }));
        }}
        totalPaise={totalPaise}
        error={errors.plan}
      />
      {rows.length === 0 && (
        <button
          type="button"
          className="text-link crm-plan-start"
          onClick={() => setRows([instalmentRow(), instalmentRow(), instalmentRow()])}
        >
          Plan three instalments
        </button>
      )}

      <EventFieldset
        legend="First event"
        draft={event}
        onChange={(next) => {
          changeEvent(next);
          touched();
        }}
        errors={errors.event}
      />

      {team === null ? (
        <p className="crm-k">Loading your team…</p>
      ) : (
        <CrewPicker
          id={CREW_ID}
          team={team}
          crew={event.crew}
          onChange={(crew) => {
            changeEvent({ crew });
            touched();
          }}
          error={errors.event.photographers}
        />
      )}

      {clashes && (
        <DoubleBookingWarning
          clashes={clashes}
          busy={busy}
          onAddAnyway={() => void save(true)}
          onCancel={() => {
            setClashes(null);
            document.getElementById(CREW_ID)?.focus();
          }}
        />
      )}
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}

      <div className="crm-actions">
        <Button type="submit" disabled={busy || team === null || clashes !== null}>
          {busy && !clashes ? 'Confirming…' : 'Confirm deal'}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Confirm deal as a page of its own (/enquiries/:enquiryId/confirm): the longest form of the app
 * gets the full width on every screen. Cancel goes back to the enquiry.
 */
export function ConfirmDealPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const { enquiryId = '' } = useParams();
  const navigate = useNavigate();
  const [enquiry, setEnquiry] = useState<Enquiry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const back = `/enquiries?open=${encodeURIComponent(enquiryId)}`;

  useEffect(() => {
    const controller = new AbortController();
    getEnquiry(enquiryId, controller.signal)
      .then(setEnquiry)
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(errorText(failure, 'Could not load the enquiry.'));
      });
    return () => controller.abort();
  }, [enquiryId, onSessionEnded]);

  return (
    <section className="crm crm-deal-page" aria-labelledby="deal-page-heading">
      <nav aria-label="Breadcrumb" className="crm-crumbs">
        <Link to="/enquiries">Enquiries</Link>
        {enquiry && (
          <>
            {' / '}
            <Link to={back}>{enquiry.name}</Link>
          </>
        )}{' '}
        / Confirm deal
      </nav>
      <header className="crm-header">
        <div>
          <h1 id="deal-page-heading">Confirm deal</h1>
          <p>The client, the project, its payment plan and its first event, in one step.</p>
        </div>
      </header>
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      {!enquiry && !error && <p className="crm-k">Loading the enquiry…</p>}
      {enquiry?.status === 'BOOKED' && enquiry.convertedProjectId ? (
        <p className="crm-note">
          This enquiry is already booked.{' '}
          <Link to={`/projects/${enquiry.convertedProjectId}`}>Open the project</Link>.
        </p>
      ) : (
        enquiry && (
          <ConfirmDealForm
            enquiry={enquiry}
            onCancel={() => void navigate(back)}
            onConfirmed={(projectId) => void navigate(`/projects/${projectId}`)}
            onSessionEnded={onSessionEnded}
          />
        )
      )}
    </section>
  );
}
