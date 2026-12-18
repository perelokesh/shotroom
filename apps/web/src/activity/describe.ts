import {
  ACTIVITY_KIND_LABELS as KIND_LABELS,
  DELIVERY_STATUS_LABELS,
  ENQUIRY_STATUS_LABELS,
  formatRupees,
  type ActivityItem,
  type ActivityKind,
} from '@shotroom/shared';

/** What the kind filter calls each kind. */
export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = KIND_LABELS;

const photos = (count: number) => (count === 1 ? '1 photo' : `${count} photos`);
const times = (count: number) => (count === 1 ? '' : ` (${count} times)`);
const list = (words: string[]) =>
  words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

const EVENT_CHANGES = {
  details: 'details',
  days: 'dates',
  team: 'team',
  cancelled: 'cancelled',
} as const;

const TEAM_CHANGES = {
  added: 'added',
  updated: 'changed the details of',
  deactivated: 'took off the team',
  reactivated: 'brought back',
} as const;

/** The line in words, without the project, which the page shows as a link of its own. */
export function describeActivity(item: ActivityItem): string {
  const who = item.actor?.name ?? 'Someone';
  switch (item.kind) {
    case 'enquiry.logged':
      return `${who} logged an enquiry from ${item.payload.name}`;
    case 'enquiry.status_changed': {
      const to = ENQUIRY_STATUS_LABELS[item.payload.to].toLowerCase();
      const why = item.payload.lostReason ? `: ${item.payload.lostReason}` : '';
      return `${who} moved ${item.payload.name} to ${to}${why}`;
    }
    case 'deal.confirmed':
      return `${who} confirmed the deal with ${item.payload.clientName}`;
    case 'project.created':
      return `${who} started a project for ${item.payload.clientName}`;
    case 'event.added':
      return `${who} added the event ${item.event?.name ?? item.payload.name}`;
    case 'event.changed': {
      const name = item.event?.name ?? item.payload.name;
      if (item.payload.changes.includes('cancelled')) return `${who} cancelled the event ${name}`;
      return `${who} changed the ${list(item.payload.changes.map((part) => EVENT_CHANGES[part]))} of ${name}`;
    }
    case 'clash.accepted':
      return `${who} kept ${list(item.payload.people)} on ${item.payload.eventName} despite another event those days`;
    case 'team.changed':
      return `${who} ${TEAM_CHANGES[item.payload.change]} ${item.payload.name}`;
    case 'instalments.set':
      return `${who} set ${item.payload.count === 1 ? '1 instalment' : `${item.payload.count} instalments`} adding up to ${formatRupees(item.payload.totalPaise)}`;
    case 'delivery.changed': {
      const to = DELIVERY_STATUS_LABELS[item.payload.to].toLowerCase();
      const why = item.payload.reason ? `: ${item.payload.reason}` : '';
      return item.actor
        ? `${who} moved the delivery to ${to}${why}`
        : `The delivery moved to ${to}${why}`;
    }
    case 'photos.uploaded':
      return `${who} uploaded ${photos(item.count)}`;
    case 'photos.moved':
      return `${who} moved ${photos(item.count)} here`;
    case 'share.created':
      return `${who} made the share link "${item.payload.name}" with ${photos(item.payload.photoCount)}`;
    case 'share.revoked':
      return `${who} turned off the share link "${item.payload.name}"`;
    case 'share.opened':
      return `The client opened "${item.payload.name}"${times(item.count)}`;
    case 'photos.liked':
      return `The client liked photos in "${item.payload.name}"${times(item.count)}`;
    case 'download.requested':
      return `The client downloaded from "${item.payload.name}"${times(item.count)}`;
  }
}

/** Where a line leads: its event on the project page, or the project. Null when it was deleted. */
export function activityTarget(item: ActivityItem): { to: string; label: string } | null {
  const project = item.project;
  if (!project || project.deleted) return null;
  if (item.event && !item.event.deleted) {
    return {
      to: `/projects/${project.id}?event=${encodeURIComponent(item.event.id)}`,
      label: `${item.event.name}, ${project.name}`,
    };
  }
  return { to: `/projects/${project.id}`, label: project.name };
}

const WHEN = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** "17 Dec 2026, 14:05", in the reader's time zone. */
export function formatWhen(iso: string): string {
  return WHEN.format(new Date(iso));
}
