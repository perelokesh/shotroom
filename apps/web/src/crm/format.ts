import type { DeliveryStatus, EnquiryStatus, ProjectStatus } from '@shotroom/shared';
import type { StatusTone } from '../ui/StatusDot';

// The words come from packages/shared/src/copy.ts; the tones are the web app's own.
export {
  DELIVERY_STATUS_LABELS,
  ENQUIRY_SOURCE_LABELS,
  ENQUIRY_STATUS_LABELS,
  EVENT_ROLE_LABELS,
  EVENT_STATUS_LABELS,
  PROFESSION_LABELS,
  PROJECT_STATUS_LABELS,
  formatRupees,
} from '@shotroom/shared';

export const ENQUIRY_STATUS_TONES: Record<EnquiryStatus, StatusTone> = {
  NEW: 'ink',
  TALKING: 'talking',
  BOOKED: 'booked',
  NOT_BOOKED: 'muted',
};

export const PROJECT_STATUS_TONES: Record<ProjectStatus, StatusTone> = {
  CONFIRMED: 'talking',
  COMPLETED: 'booked',
  CANCELLED: 'muted',
};

export const DELIVERY_STATUS_TONES: Record<DeliveryStatus, StatusTone> = {
  AWAITING_EVENT: 'ink',
  PHOTOS_IN: 'talking',
  GALLERY_SENT: 'talking',
  DELIVERED: 'booked',
};

/** "2027-02-14" as a local date, so no time zone moves it to the day before. */
function localDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year!, month! - 1, date!);
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** "2027-02-14" becomes "14 Feb 2027". */
export function formatCalendarDay(day: string): string {
  return DAY.format(localDate(day));
}

/** An event's dates: "14 Feb 2027", or "14 – 16 Feb 2027" when it runs for several days. */
export function formatEventDays(dateFrom: string, dateTo: string | null = null): string {
  if (!dateTo || dateTo === dateFrom) return formatCalendarDay(dateFrom);
  return DAY.formatRange(localDate(dateFrom), localDate(dateTo));
}

/** An event's dates, or "No date yet". */
export function formatEventRange(event: {
  dateFrom: string | null;
  dateTo: string | null;
}): string {
  return event.dateFrom ? formatEventDays(event.dateFrom, event.dateTo) : 'No date yet';
}

/** Zod's issues for a form, one message per field, in the words the form gives for that field. */
export function fieldErrors<Field extends string>(
  issues: readonly { path: readonly PropertyKey[] }[],
  messages: Record<Field, string>,
): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && field in messages) {
      errors[field as Field] = messages[field as Field];
    }
  }
  return errors;
}

/** What went wrong, in words for the page. */
export function errorText(failure: unknown, fallback: string): string {
  return failure instanceof Error && failure.message ? failure.message : fallback;
}

/** After a submit with errors: focus the first field that has one, once React has marked it. */
export function focusFirstInvalid(form: HTMLFormElement) {
  setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}
