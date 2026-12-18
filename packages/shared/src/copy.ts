// The words the studio screens use, in one place, so the API, the web app and its tests agree.
// The product name lives in brand.ts and the studio's name in its profile: neither is typed here.
import type { ActivityKind } from './activity';
import {
  VERSION_CONFLICT,
  type DeliveryStatus,
  type EnquirySource,
  type EnquiryStatus,
  type EventRole,
  type EventStatus,
  type InstalmentStatus,
  type PhotographerProfession,
  type ProjectStatus,
} from './crm';
import type { SetupStep } from './home';

/** The side bar, in order. The mobile bar shows the first three, Team and More. */
export const NAV = {
  home: 'Home',
  enquiries: 'Enquiries',
  projects: 'Projects',
  clients: 'Clients',
  team: 'Team',
  settings: 'Settings',
  more: 'More',
} as const;

/** A save refused because someone changed the row first (409). The form keeps what was typed. */
export const CONFLICT_MESSAGE = VERSION_CONFLICT;

export const ENQUIRY_STATUS_LABELS: Record<EnquiryStatus, string> = {
  NEW: 'New',
  TALKING: 'Talking',
  BOOKED: 'Booked',
  NOT_BOOKED: 'Not booked',
};

export const ENQUIRY_SOURCE_LABELS: Record<EnquirySource, string> = {
  MANUAL: 'Phone or in person',
  REFERRAL: 'Referral',
  INSTAGRAM: 'Instagram',
  OTHER: 'Other',
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  AWAITING_EVENT: 'Awaiting event',
  PHOTOS_IN: 'Photos in',
  GALLERY_SENT: 'Gallery sent',
  DELIVERED: 'Delivered',
};

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  SCHEDULED: 'Scheduled',
  CANCELLED: 'Cancelled',
};

export const EVENT_ROLE_LABELS: Record<EventRole, string> = {
  LEAD: 'Lead',
  SECOND_SHOOTER: 'Second shooter',
  ASSISTANT: 'Assistant',
  OTHER: 'Other',
};

export const PROFESSION_LABELS: Record<PhotographerProfession, string> = {
  PHOTOGRAPHER: 'Photographer',
  VIDEOGRAPHER: 'Videographer',
  DRONE: 'Drone',
  CINEMATOGRAPHER: 'Cinematographer',
  EDITOR: 'Editor',
};

export const INSTALMENT_STATUS_LABELS: Record<InstalmentStatus, string> = {
  PENDING: 'Due',
  PART_PAID: 'Part paid',
  PAID: 'Paid',
  CANCELLED: 'Cancelled',
};

/** The project hub's tabs, in order. */
export const PROJECT_TABS = [
  'overview',
  'events',
  'photos',
  'gallery',
  'payments',
  'activity',
] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];
export const PROJECT_TAB_LABELS: Record<ProjectTab, string> = {
  overview: 'Overview',
  events: 'Events',
  photos: 'Photos',
  gallery: 'Gallery',
  payments: 'Payments',
  activity: 'Activity',
};

export const SETUP_STEP_LABELS: Record<SetupStep, string> = {
  profile: 'Add your logo or tagline',
  team: 'Add someone to your team',
  enquiry: 'Log your first enquiry',
  photos: 'Upload photos to a project',
  gallery: 'Share your first gallery',
};

/** Reminders are shown on events for later; nothing is sent in MVP 1. */
export const REMINDER_OPTIONS = ['None', '1 day before', '2 days before', '1 week before'] as const;
export const REMINDER_NOTE = 'Reminders are not sent yet.';

export const HOME_COPY = {
  paymentsEmpty: 'Payments start with the next update',
  tomorrowEmpty: 'Nothing booked for tomorrow',
  upcomingEmpty: 'Nothing in the next two weeks',
  waitingEmpty: 'Nothing waiting',
  recentActivity: 'Recent activity',
  setupTitle: 'Get started',
} as const;

/** A line of the activity log, with no names: the page adds who and which project. */
export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  'enquiry.logged': 'Enquiry logged',
  'enquiry.status_changed': 'Enquiry moved',
  'deal.confirmed': 'Deal confirmed',
  'project.created': 'Project started',
  'event.added': 'Event added',
  'event.changed': 'Event changed',
  'clash.accepted': 'Clash accepted',
  'team.changed': 'Team changed',
  'instalments.set': 'Instalment plan set',
  'delivery.changed': 'Delivery moved',
  'photos.uploaded': 'Photos uploaded',
  'photos.moved': 'Photos moved',
  'share.created': 'Gallery link made',
  'share.revoked': 'Gallery link turned off',
  'share.opened': 'Gallery opened',
  'photos.liked': 'Photos liked',
  'download.requested': 'Download requested',
};

/** ₹ with Indian digit grouping, from integer paise: 3000000 paise is "₹30,000". */
export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
  }).format(rupees);
}

/** Whole rupees typed in a form, as paise. Null when it is not an amount. */
export function rupeesToPaise(typed: string): number | null {
  const clean = typed.replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
