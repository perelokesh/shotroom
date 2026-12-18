import type { ActivityItem, ActivityKind } from '@shotroom/shared';

/** What the kind filter calls each kind. */
export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  'deal.confirmed': 'Deals confirmed',
  'event.added': 'Events added',
  'photos.uploaded': 'Photos uploaded',
  'share.created': 'Share links made',
};

const photos = (count: number) => (count === 1 ? '1 photo' : `${count} photos`);

/** The line in words, without the project, which the page shows as a link of its own. */
export function describeActivity(item: ActivityItem): string {
  const who = item.actor?.name ?? 'Someone';
  switch (item.kind) {
    case 'deal.confirmed':
      return `${who} confirmed the deal with ${item.payload.clientName}`;
    case 'event.added':
      return `${who} added the event ${item.event?.name ?? item.payload.name}`;
    case 'photos.uploaded':
      return `${who} uploaded ${photos(item.count)}`;
    case 'share.created':
      return `${who} made the share link "${item.payload.name}" with ${photos(item.payload.photoCount)}`;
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
