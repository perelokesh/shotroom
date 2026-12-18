import type { EnquiryStatus, PhotographerProfession, ProjectStatus } from '@shotroom/shared';
import type { StatusTone } from '../ui/StatusDot';

export const ENQUIRY_STATUS_LABELS: Record<EnquiryStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUOTED: 'Quoted',
  BOOKED: 'Booked',
  LOST: 'Not booked',
};

/** What someone on the team does, in the words the Team page and the role field use. */
export const PROFESSION_LABELS: Record<PhotographerProfession, string> = {
  PHOTOGRAPHER: 'Photographer',
  VIDEOGRAPHER: 'Videographer',
  SECOND_SHOOTER: 'Second shooter',
  EDITOR: 'Editor',
  DRONE: 'Drone',
};

export const ENQUIRY_STATUS_TONES: Record<EnquiryStatus, StatusTone> = {
  NEW: 'ink',
  CONTACTED: 'talking',
  QUOTED: 'talking',
  BOOKED: 'booked',
  LOST: 'muted',
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  PLANNED: 'Planned',
  IN_PROGRESS: 'In progress',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export const PROJECT_STATUS_TONES: Record<ProjectStatus, StatusTone> = {
  PLANNED: 'ink',
  IN_PROGRESS: 'talking',
  DELIVERED: 'booked',
  CANCELLED: 'muted',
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
export function formatEventDays(day: string, days: number): string {
  if (days <= 1) return formatCalendarDay(day);
  const start = localDate(day);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days - 1);
  return DAY.formatRange(start, end);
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
