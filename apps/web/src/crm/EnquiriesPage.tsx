import {
  ENQUIRY_SOURCES,
  ENQUIRY_STATUSES,
  createEnquiryRequestSchema,
  formatRupees,
  manualEnquiryStatusSchema,
  rupeesToPaise,
  type CreateEnquiryRequest,
  type Enquiry,
  type EnquirySource,
  type EnquiryStatus,
  type ManualEnquiryStatus,
} from '@shotroom/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { SessionEndedError } from '../photos/api';
import { Button, ButtonLink } from '../ui/Button';
import { FormPanel } from '../ui/FormPanel';
import { Sheet } from '../ui/Sheet';
import { ChipToggle } from '../ui/ChipToggle';
import { DataTable } from '../ui/DataTable';
import { FormField, SelectField, TextAreaField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import { createEnquiry, listEnquiries, setEnquiryStatus, updateEnquiry } from './enquiriesApi';
import {
  ENQUIRY_SOURCE_LABELS,
  ENQUIRY_STATUS_LABELS,
  ENQUIRY_STATUS_TONES,
  errorText,
  fieldErrors,
  focusFirstInvalid,
  formatCalendarDay,
} from './format';

type Panel =
  | { kind: 'none' }
  | { kind: 'detail'; id: string }
  | { kind: 'edit'; id: string }
  | { kind: 'log' };

const MANUAL_STATUSES = manualEnquiryStatusSchema.options;

/**
 * Enquiries the studio logged, a status filter, and a panel for the one selected. Confirming the deal
 * turns the enquiry into a client, a project and its first event with the team, and opens the project.
 */
export function EnquiriesPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<EnquiryStatus | null>(null);
  const [items, setItems] = useState<Enquiry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  // ?open=<id>, from Confirm deal's Cancel: that enquiry's details open once the list is here.
  const openParam = params.get('open');
  const [panel, setPanel] = useState<Panel>(
    openParam ? { kind: 'detail', id: openParam } : { kind: 'none' },
  );
  // Where focus was before the panel opened, to go back there when it closes.
  const opener = useRef<HTMLElement | null>(null);

  const fail = useCallback(
    (failure: unknown, fallback: string, show: (message: string) => void) => {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      show(errorText(failure, fallback));
    },
    [onSessionEnded],
  );

  useEffect(() => {
    const controller = new AbortController();
    listEnquiries({ status, signal: controller.signal })
      .then((page) => {
        setItems(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        fail(failure, 'Could not load your enquiries.', setLoadError);
      });
    return () => controller.abort();
  }, [status, fail]);

  /** Shows another status. The list empties at once, so old rows never pass for the new filter. */
  function filter(next: EnquiryStatus | null) {
    if (next === status) return;
    setItems(null);
    setLoadError(null);
    setStatus(next);
  }

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await listEnquiries({ status, cursor: nextCursor });
      setItems((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      fail(failure, 'Could not load more enquiries.', setLoadError);
    }
  }

  function open(next: Panel) {
    if (panel.kind === 'none') opener.current = document.activeElement as HTMLElement | null;
    setPanel(next);
  }

  const close = useCallback(() => {
    setPanel({ kind: 'none' });
    if (openParam) setParams({}, { replace: true });
    opener.current?.focus();
    opener.current = null;
  }, [openParam, setParams]);

  // Escape closes the panel, wherever focus is on the page.
  useEffect(() => {
    if (panel.kind === 'none') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [panel.kind, close]);

  function replace(enquiry: Enquiry) {
    setItems((current) => (current ?? []).map((item) => (item.id === enquiry.id ? enquiry : item)));
  }

  const selected =
    panel.kind === 'detail' || panel.kind === 'edit'
      ? items?.find((item) => item.id === panel.id)
      : null;
  const open_ = items?.filter(
    (item) => item.status !== 'BOOKED' && item.status !== 'NOT_BOOKED',
  ).length;

  return (
    <section className="crm" aria-labelledby="enquiries-heading">
      <header className="crm-header">
        <div>
          <h1 id="enquiries-heading">Enquiries</h1>
          <p>
            {open_ === undefined
              ? 'Confirm a deal to create its client and project.'
              : `${open_} open${nextCursor ? ' on this page' : ''}. Confirm a deal to create its client and project.`}
          </p>
        </div>
        <Button variant="ghost" onClick={() => open({ kind: 'log' })}>
          Log enquiry
        </Button>
      </header>

      <div role="group" aria-label="Show enquiries by status" className="crm-filters">
        <ChipToggle pressed={status === null} onChange={() => filter(null)}>
          All
        </ChipToggle>
        {ENQUIRY_STATUSES.map((value) => (
          <ChipToggle
            key={value}
            pressed={status === value}
            onChange={(pressed) => filter(pressed ? value : null)}
          >
            {ENQUIRY_STATUS_LABELS[value]}
          </ChipToggle>
        ))}
      </div>

      {panel.kind === 'log' && (
        <Sheet onClose={close}>
          <EnquiryForm
            onCancel={close}
            onSessionEnded={onSessionEnded}
            onSaved={(enquiry) => {
              if (status === null || status === enquiry.status) {
                setItems((current) => [enquiry, ...(current ?? [])]);
              }
              setPanel({ kind: 'detail', id: enquiry.id });
            }}
          />
        </Sheet>
      )}
      {panel.kind === 'edit' && selected && (
        <Sheet onClose={close}>
          <EnquiryForm
            key={selected.id}
            enquiry={selected}
            onCancel={() => setPanel({ kind: 'detail', id: selected.id })}
            onSessionEnded={onSessionEnded}
            onSaved={(enquiry) => {
              replace(enquiry);
              setPanel({ kind: 'detail', id: enquiry.id });
            }}
          />
        </Sheet>
      )}

      <div className="crm-split">
        <div className="crm-wide">
          <div className="crm-card table-card">
            {loadError && (
              <p role="alert" className="crm-error crm-empty">
                {loadError}
              </p>
            )}
            {items === null && !loadError && <p className="crm-empty">Loading enquiries…</p>}
            {items?.length === 0 && (
              <p className="crm-empty">
                {status
                  ? `No enquiries are ${ENQUIRY_STATUS_LABELS[status].toLowerCase()}.`
                  : 'No enquiries yet. Log the first one when someone gets in touch.'}
              </p>
            )}
            {items && items.length > 0 && (
              <DataTable
                caption="Enquiries"
                rows={items}
                rowKey={(item) => item.id}
                selectedKey={selected?.id ?? null}
                rowLabel={(item) => `${item.name}, show details`}
                onRowActivate={(item) => open({ kind: 'detail', id: item.id })}
                columns={[
                  { key: 'name', header: 'Name', cell: (item) => item.name },
                  { key: 'event', header: 'Event', cell: (item) => item.eventType ?? '–' },
                  { key: 'date', header: 'Dates', cell: datesOf },
                  {
                    key: 'quote',
                    header: 'Quote',
                    cell: (item) =>
                      item.quoteAmountPaise === null ? '–' : formatRupees(item.quoteAmountPaise),
                  },
                  {
                    key: 'follow',
                    header: 'Call back',
                    cell: (item) => (item.followUpAt ? formatCalendarDay(item.followUpAt) : '–'),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    cell: (item) => (
                      <StatusDot tone={ENQUIRY_STATUS_TONES[item.status]}>
                        {ENQUIRY_STATUS_LABELS[item.status]}
                      </StatusDot>
                    ),
                  },
                ]}
              />
            )}
          </div>
          {nextCursor && (
            <div>
              <Button variant="ghost" onClick={() => void loadMore()}>
                Show more enquiries
              </Button>
            </div>
          )}
        </div>

        {panel.kind === 'detail' && selected && (
          <Sheet onClose={close}>
            <EnquiryDetail
              key={selected.id}
              enquiry={selected}
              onClose={close}
              onChanged={replace}
              onEdit={() => setPanel({ kind: 'edit', id: selected.id })}
              onConfirm={() => void navigate(`/enquiries/${selected.id}/confirm`)}
              fail={fail}
            />
          </Sheet>
        )}
      </div>
    </section>
  );
}

/** The days they asked about: their words, else the first day, else a dash. */
function datesOf(item: Enquiry): string {
  return item.requestedDates ?? (item.eventDate ? formatCalendarDay(item.eventDate) : '–');
}

function EnquiryDetail({
  enquiry,
  onClose,
  onChanged,
  onEdit,
  onConfirm,
  fail,
}: {
  enquiry: Enquiry;
  onClose: () => void;
  onChanged: (enquiry: Enquiry) => void;
  onEdit: () => void;
  /** Opens the Confirm deal page. */
  onConfirm: () => void;
  fail: (failure: unknown, fallback: string, show: (message: string) => void) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Not booked" asks why before it moves the enquiry.
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [followUpAt, setFollowUpAt] = useState(enquiry.followUpAt ?? '');
  const [quote, setQuote] = useState(
    enquiry.quoteAmountPaise === null ? '' : String(enquiry.quoteAmountPaise / 100),
  );
  const booked = enquiry.status === 'BOOKED';
  const quotePaise = quote.trim() === '' ? null : rupeesToPaise(quote);
  const planChanged =
    followUpAt !== (enquiry.followUpAt ?? '') || quotePaise !== enquiry.quoteAmountPaise;

  useEffect(() => heading.current?.focus(), []);

  async function setStatus(status: ManualEnquiryStatus, lostReason?: string) {
    setBusy(true);
    setError(null);
    try {
      onChanged(
        await setEnquiryStatus(enquiry.id, { version: enquiry.version, status, lostReason }),
      );
      setAsking(false);
    } catch (failure) {
      // A stale version says to reload; what was typed (the reason) stays.
      fail(failure, 'The status could not be changed.', setError);
    } finally {
      setBusy(false);
    }
  }

  async function savePlan() {
    if (quote.trim() !== '' && quotePaise === null) {
      return setError('Enter the quote in rupees, such as 250000.');
    }
    setBusy(true);
    setError(null);
    try {
      onChanged(
        await updateEnquiry(enquiry.id, {
          version: enquiry.version,
          followUpAt: followUpAt || null,
          quoteAmountPaise: quotePaise,
        }),
      );
    } catch (failure) {
      fail(failure, 'The enquiry could not be saved.', setError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="crm-card crm-side ui-sheet" aria-labelledby="enquiry-detail-heading">
      <div className="crm-panel-top">
        <StatusDot tone={ENQUIRY_STATUS_TONES[enquiry.status]}>
          {ENQUIRY_STATUS_LABELS[enquiry.status]}
        </StatusDot>
        <button type="button" className="crm-close" onClick={onClose}>
          Close <span className="visually-hidden">details</span>
          <span aria-hidden="true">(Esc)</span>
        </button>
      </div>
      <h2 id="enquiry-detail-heading" ref={heading} tabIndex={-1}>
        {enquiry.name}
      </h2>
      <dl className="crm-facts">
        <dt>Came from</dt>
        <dd>{ENQUIRY_SOURCE_LABELS[enquiry.source]}</dd>
        <dt>Event</dt>
        <dd>{enquiry.eventType ?? '–'}</dd>
        <dt>Dates</dt>
        <dd>{datesOf(enquiry)}</dd>
        <dt>Place</dt>
        <dd>{enquiry.location ?? '–'}</dd>
        <dt>Email</dt>
        <dd>{enquiry.email ?? '–'}</dd>
        <dt>Phone</dt>
        <dd>{enquiry.phone ?? '–'}</dd>
        {enquiry.message && (
          <>
            <dt>Asked for</dt>
            <dd>{enquiry.message}</dd>
          </>
        )}
        {enquiry.lostReason && (
          <>
            <dt>Not booked</dt>
            <dd>{enquiry.lostReason}</dd>
          </>
        )}
      </dl>
      {!booked && (
        <div className="crm-grid-2">
          <FormField
            label="Quote (₹)"
            inputMode="decimal"
            value={quote}
            onChange={(event) => setQuote(event.target.value)}
            disabled={busy}
          />
          <FormField
            label="Call back on"
            type="date"
            value={followUpAt}
            onChange={(event) => setFollowUpAt(event.target.value)}
            disabled={busy}
          />
          {planChanged && (
            <div className="full">
              <Button variant="ghost" onClick={() => void savePlan()} disabled={busy}>
                Save quote and call back
              </Button>
            </div>
          )}
        </div>
      )}
      {!booked && !asking && (
        <SelectField
          label="Status"
          value={enquiry.status}
          disabled={busy}
          onChange={(event) => {
            const next = manualEnquiryStatusSchema.parse(event.target.value);
            if (next === 'NOT_BOOKED') setAsking(true);
            else void setStatus(next);
          }}
          className="crm-status-field"
        >
          {MANUAL_STATUSES.map((value) => (
            <option key={value} value={value}>
              {ENQUIRY_STATUS_LABELS[value]}
            </option>
          ))}
        </SelectField>
      )}
      {asking && (
        <form
          className="crm-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) void setStatus('NOT_BOOKED', reason);
          }}
        >
          <FormField
            label="Why was it not booked?"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            placeholder="Went with another studio"
            autoFocus
            required
          />
          <div className="crm-actions">
            <Button type="submit" disabled={busy || !reason.trim()}>
              Mark not booked
            </Button>
            <Button variant="ghost" onClick={() => setAsking(false)} disabled={busy}>
              Back
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="crm-error">
          {error}
        </p>
      )}
      <div className="crm-actions" style={{ marginTop: 'var(--space-5)' }}>
        {booked && enquiry.convertedProjectId ? (
          <ButtonLink to={`/projects/${enquiry.convertedProjectId}`}>Open project</ButtonLink>
        ) : (
          !asking && (
            <>
              <Button onClick={onConfirm} disabled={busy}>
                Confirm deal
              </Button>
              <Button variant="ghost" onClick={onEdit} disabled={busy}>
                Edit details
              </Button>
            </>
          )
        )}
      </div>
    </aside>
  );
}

const EMPTY = {
  name: '',
  email: '',
  phone: '',
  source: 'MANUAL' as EnquirySource,
  eventType: '',
  requestedDates: '',
  eventDate: '',
  location: '',
  message: '',
  quote: '',
  followUpAt: '',
};

const ENQUIRY_FIELD_ERRORS = {
  name: 'Enter their name, up to 120 characters.',
  email: 'Enter an email address such as name@example.com, or leave it empty.',
  phone: 'Use up to 40 characters for the phone number.',
  eventType: 'Use up to 60 characters for the event.',
  requestedDates: 'Use up to 200 characters for the dates.',
  eventDate: 'Pick a date, or leave it empty.',
  location: 'Use up to 200 characters for the place.',
  message: 'Use up to 5,000 characters.',
  quoteAmountPaise: 'Enter the quote in rupees, such as 250000, or leave it empty.',
  followUpAt: 'Pick a day, or leave it empty.',
};

/** The values of an enquiry, as its form shows them. */
const valuesOf = (enquiry: Enquiry): typeof EMPTY => ({
  name: enquiry.name,
  email: enquiry.email ?? '',
  phone: enquiry.phone ?? '',
  source: enquiry.source,
  eventType: enquiry.eventType ?? '',
  requestedDates: enquiry.requestedDates ?? '',
  eventDate: enquiry.eventDate ?? '',
  location: enquiry.location ?? '',
  message: enquiry.message ?? '',
  quote: enquiry.quoteAmountPaise === null ? '' : String(enquiry.quoteAmountPaise / 100),
  followUpAt: enquiry.followUpAt ?? '',
});

/** Logs a new enquiry, or (with `enquiry`) corrects one, with the version it read. */
function EnquiryForm({
  enquiry,
  onCancel,
  onSaved,
  onSessionEnded,
}: {
  enquiry?: Enquiry;
  onCancel: () => void;
  onSaved: (enquiry: Enquiry) => void;
  onSessionEnded: () => void;
}) {
  const [values, setValues] = useState(() => (enquiry ? valuesOf(enquiry) : EMPTY));
  const [errors, setErrors] = useState<Partial<Record<keyof typeof ENQUIRY_FIELD_ERRORS, string>>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLFormElement>(null);

  useEffect(() => first.current?.querySelector<HTMLInputElement>('input')?.focus(), []);

  const set = (field: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { quote, ...rest } = values;
    const input: CreateEnquiryRequest = {
      ...rest,
      eventDate: values.eventDate || null,
      followUpAt: values.followUpAt || null,
      quoteAmountPaise: quote.trim() === '' ? null : (rupeesToPaise(quote) ?? Number.NaN),
    };
    const checked = createEnquiryRequestSchema.safeParse(input);
    if (!checked.success) {
      setErrors(fieldErrors(checked.error.issues, ENQUIRY_FIELD_ERRORS));
      focusFirstInvalid(event.currentTarget as HTMLFormElement);
      return;
    }
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      onSaved(
        enquiry
          ? await updateEnquiry(enquiry.id, { ...input, version: enquiry.version })
          : await createEnquiry(input),
      );
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      // What was typed stays; a stale version says to reload.
      setError(errorText(failure, 'The enquiry could not be saved.'));
      setBusy(false);
    }
  }

  return (
    <FormPanel
      formRef={first}
      headingId="log-enquiry-heading"
      title={enquiry ? `Edit ${enquiry.name}` : 'Log an enquiry'}
      onSubmit={(event) => void submit(event)}
      onCancel={onCancel}
      submitLabel="Save enquiry"
      busy={busy}
      error={error}
    >
      <FormField
        className="full"
        label="Name"
        value={values.name}
        onChange={set('name')}
        error={errors.name}
        autoComplete="off"
        required
      />
      <FormField
        label="Email"
        type="email"
        value={values.email}
        onChange={set('email')}
        error={errors.email}
        autoComplete="off"
      />
      <FormField
        label="Phone"
        type="tel"
        value={values.phone}
        onChange={set('phone')}
        error={errors.phone}
        autoComplete="off"
      />
      <SelectField label="Came from" value={values.source} onChange={set('source')}>
        {ENQUIRY_SOURCES.map((value) => (
          <option key={value} value={value}>
            {ENQUIRY_SOURCE_LABELS[value]}
          </option>
        ))}
      </SelectField>
      <FormField
        label="Event"
        value={values.eventType}
        onChange={set('eventType')}
        error={errors.eventType}
        placeholder="Wedding"
      />
      <FormField
        label="Dates they asked about"
        value={values.requestedDates}
        onChange={set('requestedDates')}
        error={errors.requestedDates}
        placeholder="12 to 14 Feb 2027"
      />
      <FormField
        label="First day"
        type="date"
        value={values.eventDate}
        onChange={set('eventDate')}
        error={errors.eventDate}
        hint="When it is known. Confirm deal starts the first event on it."
      />
      <FormField
        label="Place"
        value={values.location}
        onChange={set('location')}
        error={errors.location}
      />
      <TextAreaField
        className="full"
        label="What they asked for"
        value={values.message}
        onChange={set('message')}
        error={errors.message}
      />
      <FormField
        label="Quote (₹)"
        inputMode="decimal"
        value={values.quote}
        onChange={set('quote')}
        error={errors.quoteAmountPaise}
      />
      <FormField
        label="Call back on"
        type="date"
        value={values.followUpAt}
        onChange={set('followUpAt')}
        error={errors.followUpAt}
        hint="Home lists it on the day."
      />
    </FormPanel>
  );
}
