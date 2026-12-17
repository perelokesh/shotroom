import type { ProjectDetail } from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import { SessionEndedError } from '../photos/api';
import { RequestError } from '../api/http';
import { ShareDialog } from '../shares/ShareDialog';
import { handOverFiles } from '../upload/handOver';
import { AddPhotosButton } from '../upload/UploadDropZone';
import { UploadPanel } from '../upload/UploadPanel';
import { Button, ButtonLink } from '../ui/Button';
import { Chip } from '../ui/ChipToggle';
import { DataTable } from '../ui/DataTable';
import { StatusDot } from '../ui/StatusDot';
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_TONES, errorText, formatEventDays } from './format';
import { getProject, projectPhotoIds } from './projectsApi';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; project: ProjectDetail }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

type Tab = 'overview' | 'photos';

/**
 * One project, in two tabs. Overview: its events and who shoots them, its client, and its
 * instalment plan. Photos: its photos, to upload, select, move and share.
 */
export function ProjectPage({
  onSessionEnded,
  tab = 'overview',
}: {
  onSessionEnded: () => void;
  tab?: Tab;
}) {
  const { projectId = '' } = useParams();
  // A new key for each project, so nothing of the last one shows while the next loads.
  return (
    <ProjectView key={projectId} projectId={projectId} tab={tab} onSessionEnded={onSessionEnded} />
  );
}

function ProjectView({
  projectId,
  tab,
  onSessionEnded,
}: {
  projectId: string;
  tab: Tab;
  onSessionEnded: () => void;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  // ?event=<id>, from a line of the activity log: that event's row is marked.
  const [params] = useSearchParams();
  const highlighted = params.get('event');
  const [share, setShare] = useState<
    { kind: 'closed' } | { kind: 'finding' } | { kind: 'open'; imageIds: string[] }
  >({ kind: 'closed' });
  const [shareNote, setShareNote] = useState<string | null>(null);
  const navigate = useNavigate();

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
        setLoad({ kind: 'error', message: errorText(failure, 'Could not load the project.') });
      });
    return () => controller.abort();
  }, [projectId, onSessionEnded]);

  async function openShare() {
    setShare({ kind: 'finding' });
    setShareNote(null);
    try {
      const imageIds = await projectPhotoIds(projectId);
      if (imageIds.length === 0) {
        setShare({ kind: 'closed' });
        setShareNote('This project has no photos yet. Add them under Photos, then share them.');
        return;
      }
      setShare({ kind: 'open', imageIds });
    } catch (failure) {
      setShare({ kind: 'closed' });
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setShareNote(errorText(failure, "Could not find the project's photos."));
    }
  }

  if (load.kind === 'loading') return <p className="crm-k">Loading the project…</p>;
  if (load.kind === 'missing') {
    return (
      <section className="crm">
        <h1>Project not found</h1>
        <p>
          It may have been removed. <Link to="/projects">See all projects</Link>.
        </p>
      </section>
    );
  }
  if (load.kind === 'error') {
    return (
      <p role="alert" className="crm-error">
        {load.message}
      </p>
    );
  }

  const { project } = load;
  const places = [...new Set(project.events.map((event) => event.location).filter(Boolean))];
  const summary = [
    project.client?.name ?? (project.isImported ? 'Photos and links from before projects' : null),
    project.events.length === 1 ? '1 event' : `${project.events.length} events`,
    ...places.slice(0, 2),
  ]
    .filter(Boolean)
    .join(', ');
  const tabs: { key: Tab; label: string; to: string }[] = [
    { key: 'overview', label: 'Overview', to: `/projects/${project.id}` },
    { key: 'photos', label: 'Photos', to: `/projects/${project.id}/photos` },
  ];

  return (
    <section className="crm" aria-labelledby="project-heading">
      <header className="crm-header">
        <div>
          <nav aria-label="Breadcrumb" className="crm-crumbs">
            <Link to="/projects">Projects</Link> / {project.name}
          </nav>
          <h1 id="project-heading">{project.name}</h1>
          <p>{summary}</p>
        </div>
        <div className="crm-actions">
          <Button
            variant="ghost"
            onClick={() => void openShare()}
            disabled={share.kind === 'finding'}
          >
            {share.kind === 'finding' ? 'Finding photos…' : 'Share gallery'}
          </Button>
          {/* On the Photos tab the library has its own "Add photos". */}
          {tab === 'overview' && (
            <AddPhotosButton
              onFiles={(files) => {
                handOverFiles(project.id, files);
                void navigate(`/projects/${project.id}/photos`);
              }}
            />
          )}
          <ButtonLink to={`/projects/${project.id}/events/new`}>Add event</ButtonLink>
        </div>
      </header>
      {shareNote && (
        <p role="status" className="crm-note" style={{ marginBottom: 'var(--space-5)' }}>
          {shareNote}
        </p>
      )}

      <nav aria-label="Project" className="crm-tabs">
        <ul>
          {tabs.map((item) => (
            <li key={item.key}>
              <NavLink to={item.to} end>
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {tab === 'photos' ? (
        <UploadPanel
          project={{ id: project.id, name: project.name }}
          onSessionEnded={onSessionEnded}
        />
      ) : (
        <div className="crm-split">
          <div className="crm-wide">
            <div className="crm-card table-card">
              {project.events.length === 0 ? (
                <p className="crm-empty">
                  No events yet. Add the first day, its place and who is shooting.
                </p>
              ) : (
                <DataTable
                  caption="Events"
                  rows={project.events}
                  rowKey={(event) => event.id}
                  selectedKey={highlighted}
                  rowLabel={(event) => `${event.name}, open the event and its photos`}
                  onRowActivate={(event) =>
                    void navigate(`/projects/${project.id}/events/${event.id}`)
                  }
                  columns={[
                    { key: 'name', header: 'Event', cell: (event) => event.name },
                    {
                      key: 'date',
                      header: 'Date',
                      cell: (event) =>
                        event.date ? (
                          <span className="nowrap">{formatEventDays(event.date, event.days)}</span>
                        ) : (
                          '–'
                        ),
                    },
                    { key: 'start', header: 'Start', cell: (event) => event.startTime ?? '–' },
                    { key: 'place', header: 'Place', cell: (event) => event.location ?? '–' },
                    {
                      key: 'crew',
                      header: 'Photographers',
                      cell: (event) =>
                        event.photographers.length === 0 ? (
                          <span className="crm-k">No one yet</span>
                        ) : (
                          <ul className="crm-chips" aria-label={`Photographers for ${event.name}`}>
                            {event.photographers.map((person) => (
                              <li key={person.id}>
                                <Chip>
                                  {person.name}
                                  {person.role && (
                                    <span className="ui-chip-role">, {person.role}</span>
                                  )}
                                </Chip>
                              </li>
                            ))}
                          </ul>
                        ),
                    },
                  ]}
                />
              )}
            </div>

            <div className="crm-card">
              <div className="crm-k">Client</div>
              <div style={{ fontSize: 18, fontWeight: 500, margin: '4px 0 10px' }}>
                {project.client?.name ?? 'No client'}
              </div>
              <dl className="crm-facts" style={{ margin: 0 }}>
                <dt>Phone</dt>
                <dd>{project.client?.phone ?? '–'}</dd>
                <dt>Email</dt>
                <dd>{project.client?.email ?? '–'}</dd>
                <dt>Status</dt>
                <dd>
                  <StatusDot tone={PROJECT_STATUS_TONES[project.status]}>
                    {PROJECT_STATUS_LABELS[project.status]}
                  </StatusDot>
                </dd>
              </dl>
            </div>
          </div>

          <section className="crm-card crm-side" aria-labelledby="instalments-heading">
            <h2 id="instalments-heading" className="crm-k" style={{ margin: 0, fontSize: 13 }}>
              Instalment plan
            </h2>
            <p style={{ margin: '6px 0 14px', fontSize: 18, fontWeight: 500 }}>No plan yet</p>
            <table className="ui-table">
              <caption className="visually-hidden">Instalments</caption>
              <thead>
                <tr>
                  <th scope="col">No.</th>
                  <th scope="col">Due</th>
                  <th scope="col" className="end">
                    Amount
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={4} className="crm-k">
                    Instalments will show here once payments are set up for this project.
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="crm-note" style={{ marginTop: 'var(--space-4)' }}>
              Reminder 1 week before each due date, on WhatsApp and Gmail.
            </p>
          </section>
        </div>
      )}

      {share.kind === 'open' && (
        <ShareDialog
          project={{ id: project.id, name: project.name }}
          imageIds={share.imageIds}
          onClose={() => setShare({ kind: 'closed' })}
        />
      )}
    </section>
  );
}
