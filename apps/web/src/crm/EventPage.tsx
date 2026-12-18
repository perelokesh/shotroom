import type { ProjectDetail } from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { RequestError, SessionEndedError } from '../api/http';
import { ButtonLink } from '../ui/Button';
import { Chip } from '../ui/ChipToggle';
import { StatusDot } from '../ui/StatusDot';
import { UploadPanel } from '../upload/UploadPanel';
import { EVENT_ROLE_LABELS, errorText, formatEventRange } from './format';
import { getProject } from './projectsApi';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; project: ProjectDetail }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

/**
 * One event of a project: when and where, who shoots it, and its photos. "Add photos" here files
 * them under this event.
 */
export function EventPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const { projectId = '', eventId = '' } = useParams();
  // A new key for each event, so nothing of the last one shows while the next loads.
  return (
    <EventView
      key={`${projectId}/${eventId}`}
      projectId={projectId}
      eventId={eventId}
      onSessionEnded={onSessionEnded}
    />
  );
}

function EventView({
  projectId,
  eventId,
  onSessionEnded,
}: {
  projectId: string;
  eventId: string;
  onSessionEnded: () => void;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    getProject(projectId, controller.signal)
      .then((project) => setLoad({ kind: 'ready', project }))
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        if (failure instanceof RequestError && failure.status === 404) {
          return setLoad({ kind: 'missing' });
        }
        setLoad({ kind: 'error', message: errorText(failure, 'Could not load the event.') });
      });
    return () => controller.abort();
  }, [projectId, onSessionEnded]);

  if (load.kind === 'loading') return <p className="crm-k">Loading the event…</p>;
  if (load.kind === 'error') {
    return (
      <p role="alert" className="crm-error">
        {load.message}
      </p>
    );
  }
  const event =
    load.kind === 'ready' ? load.project.events.find((item) => item.id === eventId) : undefined;
  if (load.kind === 'missing' || !event) {
    return (
      <section className="crm">
        <h1>Event not found</h1>
        <p>
          It may have been removed. <Link to={`/projects/${projectId}`}>Back to the project</Link>.
        </p>
      </section>
    );
  }

  const { project } = load as { project: ProjectDetail };
  return (
    <section className="crm" aria-labelledby="event-heading">
      <header className="crm-header">
        <div>
          <nav aria-label="Breadcrumb" className="crm-crumbs">
            <Link to="/projects">Projects</Link> /{' '}
            <Link to={`/projects/${project.id}`}>{project.name}</Link> / {event.name}
          </nav>
          <h1 id="event-heading">{event.name}</h1>
          <p>
            {[formatEventRange(event), event.startTime, event.venue].filter(Boolean).join(' · ')}
            {event.status === 'CANCELLED' && (
              <>
                {' · '}
                <StatusDot tone="muted">Cancelled</StatusDot>
              </>
            )}
          </p>
        </div>
        {event.status === 'SCHEDULED' && (
          <ButtonLink variant="ghost" to={`/projects/${project.id}/events/${event.id}/edit`}>
            Edit event
          </ButtonLink>
        )}
      </header>

      <div className="crm-card event-crew">
        <h2 className="crm-k">Team</h2>
        {event.photographers.length === 0 ? (
          <p className="crm-k">
            No one yet.{' '}
            <Link className="text-link" to={`/projects/${project.id}/events/${event.id}/edit`}>
              Choose the team
            </Link>
            .
          </p>
        ) : (
          <ul className="crm-chips" aria-label={`Photographers for ${event.name}`}>
            {event.photographers.map((person) => (
              <li key={person.id}>
                <Chip>
                  {person.name}
                  {person.role && (
                    <span className="ui-chip-role">, {EVENT_ROLE_LABELS[person.role]}</span>
                  )}
                </Chip>
              </li>
            ))}
          </ul>
        )}
      </div>

      <UploadPanel
        project={{ id: project.id, name: project.name }}
        event={{ id: event.id, name: event.name }}
        onSessionEnded={onSessionEnded}
      />
    </section>
  );
}
