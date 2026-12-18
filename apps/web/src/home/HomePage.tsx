import type { HomeEvent, HomeResponse, HomeWaitingItem } from '@shotroom/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ActivityLine } from '../activity/ActivityPage';
import { formatWhen } from '../activity/describe';
import { SessionEndedError } from '../api/http';
import {
  formatCalendarDay,
  formatEventDays,
  ENQUIRY_STATUS_LABELS,
  errorText,
} from '../crm/format';
import { Chip } from '../ui/ChipToggle';
import { StatusDot } from '../ui/StatusDot';
import { getHome, localToday } from './api';

type Load =
  { kind: 'loading' } | { kind: 'ready'; home: HomeResponse } | { kind: 'error'; message: string };

/** Requests still on their way, by loader and day. */
const inFlight = new WeakMap<typeof getHome, { today: string; answer: Promise<HomeResponse> }>();

/**
 * One request per visit: a page mounted again while its request is still on the way (React does
 * that in development, and on a quick back-and-forth) reuses it instead of asking twice. Once it
 * is answered, the next visit asks again, so Home is never stale.
 */
function shared(loadHome: typeof getHome, today: string): Promise<HomeResponse> {
  const pending = inFlight.get(loadHome);
  if (pending?.today === today) return pending.answer;
  const answer = loadHome({ today });
  inFlight.set(loadHome, { today, answer });
  const forget = () => {
    if (inFlight.get(loadHome)?.answer === answer) inFlight.delete(loadHome);
  };
  answer.then(forget, forget);
  return answer;
}

/**
 * What needs the studio's attention: tomorrow's shoots and who is on them, payments due, the next
 * two weeks, work left waiting and the newest activity. All of it comes from one request.
 */
export function HomePage({
  onSessionEnded,
  load: loadHome = getHome,
}: {
  onSessionEnded: () => void;
  /** Replaceable in tests. */
  load?: typeof getHome;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  useEffect(() => {
    // Leaving the page only stops listening: the request may serve the next mount (see `shared`).
    let listening = true;
    shared(loadHome, localToday())
      .then((home) => listening && setLoad({ kind: 'ready', home }))
      .catch((failure: unknown) => {
        if (!listening) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setLoad({ kind: 'error', message: errorText(failure, 'Could not load Home.') });
      });
    return () => {
      listening = false;
    };
  }, [loadHome, onSessionEnded]);

  return (
    <section className="crm" aria-labelledby="home-heading">
      <header className="crm-header">
        <div>
          <h1 id="home-heading">Home</h1>
          <p>
            {load.kind === 'ready'
              ? `${formatCalendarDay(load.home.today)}. What needs you today and in the next two weeks.`
              : 'What needs you today and in the next two weeks.'}
          </p>
        </div>
      </header>
      {load.kind === 'loading' && <p className="crm-k">Loading Home…</p>}
      {load.kind === 'error' && (
        <p role="alert" className="crm-error">
          {load.message}
        </p>
      )}
      {load.kind === 'ready' && <HomeSections home={load.home} />}
    </section>
  );
}

function HomeSections({ home }: { home: HomeResponse }) {
  return (
    <div className="home-grid">
      <HomeSection
        id="home-tomorrow"
        title="Tomorrow"
        count={home.tomorrow.count}
        shown={home.tomorrow.items.length}
        more={{ to: '/projects', label: 'All projects' }}
        empty="Nothing booked for tomorrow."
      >
        <EventList events={home.tomorrow.items} label="Tomorrow's events" />
      </HomeSection>

      {/* Payments do not exist yet: no count, no list, and no made-up amounts. */}
      <section className="crm-card home-section" aria-labelledby="home-payments">
        <div className="home-section-head">
          <h2 id="home-payments">Payments due</h2>
        </div>
        <p className="crm-k">Payments start with the next update</p>
      </section>

      <HomeSection
        id="home-upcoming"
        title="Coming up"
        count={home.upcoming.count}
        shown={home.upcoming.items.length}
        more={{ to: '/projects', label: 'All projects' }}
        empty="Nothing else booked in the next two weeks."
      >
        <EventList events={home.upcoming.items} label="Events in the next two weeks" />
      </HomeSection>

      <HomeSection
        id="home-waiting"
        title="Waiting for you"
        count={home.waiting.count}
        shown={home.waiting.items.length}
        more={{ to: '/enquiries', label: 'Enquiries' }}
        empty="Nothing waiting. Replies, uploads and links are up to date."
      >
        <ul className="home-list" aria-label="Work waiting">
          {home.waiting.items.map((item) => (
            <WaitingLine key={waitingKey(item)} item={item} today={home.today} />
          ))}
        </ul>
      </HomeSection>

      <HomeSection
        id="home-activity"
        title="Recent activity"
        count={home.activity.count}
        shown={home.activity.items.length}
        more={{ to: '/activity', label: 'All activity' }}
        empty="Nothing yet. Confirm a deal, add an event or upload photos, and it shows here."
        wide
      >
        <ol className="activity-list" aria-label="Recent activity, newest first">
          {home.activity.items.map((item) => (
            <ActivityLine key={item.id} item={item} />
          ))}
        </ol>
      </HomeSection>
    </div>
  );
}

/** A card with a heading, its count, a link to the full list, and a hint when it is empty. */
function HomeSection({
  id,
  title,
  count,
  shown,
  more,
  empty,
  wide = false,
  children,
}: {
  id: string;
  title: string;
  count: number;
  shown: number;
  more: { to: string; label: string };
  empty: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`crm-card home-section${wide ? ' home-wide' : ''}`} aria-labelledby={id}>
      <div className="home-section-head">
        <h2 id={id}>
          {title} <span className="home-count">{count}</span>
        </h2>
        <Link className="text-link" to={more.to}>
          {more.label}
        </Link>
      </div>
      {count === 0 ? <p className="crm-k">{empty}</p> : children}
      {count > shown && (
        <p className="crm-k home-more">
          Showing {shown} of {count}.
        </p>
      )}
    </section>
  );
}

function EventList({ events, label }: { events: HomeEvent[]; label: string }) {
  return (
    <ul className="home-list" aria-label={label}>
      {events.map((event) => (
        <li key={event.id} className={event.clashes.length > 0 ? 'clash' : undefined}>
          <Link className="text-link" to={`/projects/${event.project.id}/events/${event.id}`}>
            {event.name}
          </Link>
          <span className="crm-k">
            {[
              event.project.name,
              formatEventDays(event.date, event.days),
              event.startTime,
              event.location,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {event.photographers.length === 0 ? (
            <span className="crm-k">No one on it yet</span>
          ) : (
            <ul className="crm-chips" aria-label={`Photographers for ${event.name}`}>
              {event.photographers.map((person) => (
                <li key={person.id}>
                  <Chip>
                    {person.name}
                    {person.role && <span className="ui-chip-role">, {person.role}</span>}
                  </Chip>
                </li>
              ))}
            </ul>
          )}
          {event.clashes.map((clash) => (
            <StatusDot key={`${clash.photographer.id}-${clash.event.id}`} tone="alert">
              {clash.photographer.name} is also on {clash.event.name} ({clash.project.name})
            </StatusDot>
          ))}
        </li>
      ))}
    </ul>
  );
}

const waitingKey = (item: HomeWaitingItem) =>
  item.kind === 'link-expiring'
    ? `link-${item.link.id}`
    : item.kind === 'enquiry-follow-up'
      ? `enquiry-${item.enquiry.id}`
      : `event-${item.event.id}`;

function WaitingLine({ item, today }: { item: HomeWaitingItem; today: string }) {
  if (item.kind === 'link-expiring') {
    return (
      <li>
        <Link className="text-link" to="/links">
          {item.link.name}
        </Link>
        <span className="crm-k">
          Link for {item.project.name} ends {formatWhen(item.link.expiresAt)}. Extend it or let it
          go.
        </span>
      </li>
    );
  }
  if (item.kind === 'enquiry-follow-up') {
    const since = item.enquiry.updatedAt.slice(0, 10);
    return (
      <li>
        <Link className="text-link" to="/enquiries">
          {item.enquiry.name}
        </Link>
        <span className="crm-k">
          {ENQUIRY_STATUS_LABELS[item.enquiry.status]}, no change since{' '}
          {since === today ? 'today' : formatCalendarDay(since)}. Follow up.
        </span>
      </li>
    );
  }
  return (
    <li>
      <Link className="text-link" to={`/projects/${item.project.id}/events/${item.event.id}`}>
        {item.event.name}
      </Link>
      <span className="crm-k">
        {item.project.name}, {formatEventDays(item.event.date, item.event.days)}. Over, and no
        photos are under it yet.
      </span>
    </li>
  );
}
