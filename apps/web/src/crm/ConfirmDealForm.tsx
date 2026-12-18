// "Confirm deal": the enquiry becomes a client, a project and its first event with the team, in one
// call to the convert endpoint. Nothing is saved until the studio confirms, and a refusal saves nothing.
import {
  convertEnquiryRequestSchema,
  defaultProjectNameOf,
  type ConvertEnquiryRequest,
  type Enquiry,
  type EventClash,
  type Photographer,
} from '@shotroom/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SessionEndedError } from '../photos/api';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';
import { convertEnquiry } from './enquiriesApi';
import {
  CrewPicker,
  DoubleBookingWarning,
  EVENT_FIELD_ERRORS,
  EventFieldset,
  eventRequest,
  useEventDraft,
  type EventFieldErrors,
} from './EventFields';
import { doubleBookingOf } from './eventsApi';
import { errorText, fieldErrors, focusFirstInvalid } from './format';
import { listActiveTeam } from './teamApi';

const CLIENT_FIELD_ERRORS = {
  name: "Enter the client's name, up to 120 characters.",
  email: 'Enter an email address such as name@example.com, or leave it empty.',
  phone: 'Use up to 40 characters for the phone number.',
};
const PROJECT_FIELD_ERRORS = { projectName: 'Enter a project name, up to 120 characters.' };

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
  const [event, changeEvent] = useEventDraft({
    name: enquiry.eventType ?? '',
    date: enquiry.eventDate ?? '',
    location: enquiry.location ?? '',
  });
  const [errors, setErrors] = useState<{
    client: Partial<Record<keyof typeof CLIENT_FIELD_ERRORS, string>>;
    project: Partial<Record<keyof typeof PROJECT_FIELD_ERRORS, string>>;
    event: EventFieldErrors;
  }>({ client: {}, project: {}, event: {} });
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<EventClash[] | null>(null);
  const [busy, setBusy] = useState(false);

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

  const request = (): ConvertEnquiryRequest => ({
    projectName,
    client,
    firstEvent: eventRequest(event, team ?? []),
  });

  async function save(allowDoubleBooking: boolean) {
    setBusy(true);
    setError(null);
    try {
      const { project } = await convertEnquiry(enquiry.id, { ...request(), allowDoubleBooking });
      onConfirmed(project.id);
    } catch (failure) {
      setBusy(false);
      if (failure instanceof SessionEndedError) return onSessionEnded();
      const booked = doubleBookingOf(failure);
      if (booked) return setClashes(booked.clashes);
      setClashes(null);
      setError(errorText(failure, 'The deal could not be confirmed.'));
    }
  }

  function submit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const checked = convertEnquiryRequestSchema.safeParse(request());
    if (!checked.success) {
      const { issues } = checked.error;
      setErrors({
        client: fieldErrors(under(issues, 'client'), CLIENT_FIELD_ERRORS),
        project: fieldErrors(issues, PROJECT_FIELD_ERRORS),
        event: fieldErrors(under(issues, 'firstEvent'), EVENT_FIELD_ERRORS),
      });
      focusFirstInvalid(formEvent.currentTarget);
      return;
    }
    setErrors({ client: {}, project: {}, event: {} });
    void save(false);
  }

  const touched = () => setClashes(null);

  return (
    <form
      className="crm-card crm-side crm-form"
      aria-labelledby="confirm-deal-heading"
      noValidate
      onSubmit={submit}
    >
      <div className="crm-panel-top">
        <span className="crm-k">Confirm deal</span>
        <button type="button" className="crm-close" onClick={onCancel}>
          Back <span className="visually-hidden">to the enquiry</span>
        </button>
      </div>
      <h2 id="confirm-deal-heading" ref={heading} tabIndex={-1} className="crm-form-title">
        {enquiry.name}
      </h2>
      <p className="crm-k">
        Makes the client, the project and its first event in one step. Nothing is saved until you
        confirm.
      </p>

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
          error={errors.project.projectName}
          required
        />
      </fieldset>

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
