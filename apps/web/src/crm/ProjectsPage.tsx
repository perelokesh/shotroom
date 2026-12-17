import type { Project } from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { SessionEndedError } from '../photos/api';
import { Button } from '../ui/Button';
import { DataTable } from '../ui/DataTable';
import { StatusDot } from '../ui/StatusDot';
import {
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_TONES,
  errorText,
  formatCalendarDay,
} from './format';
import { listProjects } from './projectsApi';

/** Every booked project, newest first. A project comes from confirming an enquiry. */
export function ProjectsPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [items, setItems] = useState<Project[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listProjects({ signal: controller.signal })
      .then((page) => {
        setItems(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setError(errorText(failure, 'Could not load your projects.'));
      });
    return () => controller.abort();
  }, [onSessionEnded]);

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await listProjects({ cursor: nextCursor });
      setItems((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(errorText(failure, 'Could not load more projects.'));
    }
  }

  return (
    <section className="crm" aria-labelledby="projects-heading">
      <header className="crm-header">
        <div>
          <h1 id="projects-heading">Projects</h1>
          <p>Each confirmed deal becomes a project, with its client and events.</p>
        </div>
      </header>
      <div className="crm-card table-card">
        {error && (
          <p role="alert" className="crm-error crm-empty">
            {error}
          </p>
        )}
        {items === null && !error && <p className="crm-empty">Loading projects…</p>}
        {items?.length === 0 && (
          <p className="crm-empty">
            No projects yet. <Link to="/enquiries">Confirm a deal on an enquiry</Link> to make one.
          </p>
        )}
        {items && items.length > 0 && (
          <DataTable
            caption="Projects"
            rows={items}
            rowKey={(project) => project.id}
            columns={[
              {
                key: 'name',
                header: 'Project',
                cell: (project) => <Link to={`/projects/${project.id}`}>{project.name}</Link>,
              },
              { key: 'client', header: 'Client', cell: (project) => project.client?.name ?? '–' },
              {
                key: 'date',
                header: 'Date',
                cell: (project) => (project.date ? formatCalendarDay(project.date) : '–'),
              },
              {
                key: 'status',
                header: 'Status',
                cell: (project) => (
                  <StatusDot tone={PROJECT_STATUS_TONES[project.status]}>
                    {PROJECT_STATUS_LABELS[project.status]}
                  </StatusDot>
                ),
              },
            ]}
          />
        )}
      </div>
      {nextCursor && (
        <p>
          <Button variant="ghost" onClick={() => void loadMore()}>
            Show more projects
          </Button>
        </p>
      )}
    </section>
  );
}
