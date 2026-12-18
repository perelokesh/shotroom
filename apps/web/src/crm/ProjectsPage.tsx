import {
  DELIVERY_STATUSES,
  deliveryStatusSchema,
  formatRupees,
  projectStatusSchema,
  type Project,
} from '@shotroom/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { NewProjectForm } from './ClientsPage';
import { SessionEndedError } from '../photos/api';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { DataTable } from '../ui/DataTable';
import { FormField, SelectField } from '../ui/FormField';
import { StatusDot } from '../ui/StatusDot';
import {
  DELIVERY_STATUS_LABELS,
  DELIVERY_STATUS_TONES,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_TONES,
  errorText,
  formatCalendarDay,
} from './format';
import { listProjects, type ProjectFilter } from './projectsApi';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Cancelling is on hold for MVP 1, so the filter offers the two statuses a project can reach.
const SHOWN_STATUSES = ['CONFIRMED', 'COMPLETED'] as const;

/**
 * Every project, newest first, filtered by status, delivery and wedding date. The filters live in
 * the address (?status=&deliveryStatus=&from=&to=), so a filtered view can be linked to.
 */
export function ProjectsPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [params, setParams] = useSearchParams();
  const status = projectStatusSchema.safeParse(params.get('status')).data ?? null;
  const deliveryStatus = deliveryStatusSchema.safeParse(params.get('deliveryStatus')).data ?? null;
  const from = DAY.test(params.get('from') ?? '') ? params.get('from') : null;
  const to = DAY.test(params.get('to') ?? '') ? params.get('to') : null;
  const filter: ProjectFilter = { status, deliveryStatus, from, to };
  const filterKey = JSON.stringify(filter);
  // ?new=1 opens New project (from the empty Clients list, or a link).
  const creating = params.get('new') === '1';
  const setCreating = useCallback(
    (on: boolean) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (on) next.set('new', '1');
          else next.delete('new');
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  useEffect(() => {
    if (!creating) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setCreating(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [creating, setCreating]);

  // What was loaded, and for which filters: rows of other filters never show as these.
  const [loaded, setLoaded] = useState<{
    key: string;
    items: Project[];
    nextCursor: string | null;
  } | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const items = loaded?.key === filterKey ? loaded.items : null;
  const nextCursor = loaded?.key === filterKey ? loaded.nextCursor : null;
  const error = failed?.key === filterKey ? failed.message : null;
  const setError = (message: string) => setFailed({ key: filterKey, message });

  useEffect(() => {
    const controller = new AbortController();
    listProjects({ ...(JSON.parse(filterKey) as ProjectFilter), signal: controller.signal })
      .then((page) => setLoaded({ key: filterKey, items: page.items, nextCursor: page.nextCursor }))
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof SessionEndedError) return onSessionEnded();
        setFailed({ key: filterKey, message: errorText(failure, 'Could not load your projects.') });
      });
    return () => controller.abort();
  }, [filterKey, onSessionEnded]);

  function set(name: keyof ProjectFilter, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  }

  async function loadMore() {
    if (!nextCursor) return;
    try {
      const page = await listProjects({ ...filter, cursor: nextCursor });
      setLoaded({
        key: filterKey,
        items: [...(items ?? []), ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (failure) {
      if (failure instanceof SessionEndedError) return onSessionEnded();
      setError(errorText(failure, 'Could not load more projects.'));
    }
  }

  const filtered = Object.values(filter).some(Boolean);
  const clearFilters = () => setParams(creating ? { new: '1' } : {}, { replace: true });

  return (
    <section className="crm" aria-labelledby="projects-heading">
      <header className="crm-header">
        <div>
          <h1 id="projects-heading">Projects</h1>
          <p>Each confirmed deal becomes a project, with its client, events and payments.</p>
        </div>
        <Button onClick={() => setCreating(true)}>New project</Button>
      </header>
      {creating && (
        <Sheet onClose={() => setCreating(false)}>
          <NewProjectForm onCancel={() => setCreating(false)} onSessionEnded={onSessionEnded} />
        </Sheet>
      )}
      <div role="group" aria-label="Filter projects" className="crm-filter-row">
        <SelectField
          label="Status"
          value={status ?? ''}
          onChange={(e) => set('status', e.target.value)}
        >
          <option value="">Any</option>
          {SHOWN_STATUSES.map((value) => (
            <option key={value} value={value}>
              {PROJECT_STATUS_LABELS[value]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Delivery"
          value={deliveryStatus ?? ''}
          onChange={(e) => set('deliveryStatus', e.target.value)}
        >
          <option value="">Any</option>
          {DELIVERY_STATUSES.map((value) => (
            <option key={value} value={value}>
              {DELIVERY_STATUS_LABELS[value]}
            </option>
          ))}
        </SelectField>
        <FormField
          label="Wedding from"
          type="date"
          value={from ?? ''}
          onChange={(e) => set('from', e.target.value)}
        />
        <FormField
          label="Wedding to"
          type="date"
          value={to ?? ''}
          min={from ?? undefined}
          onChange={(e) => set('to', e.target.value)}
        />
        {filtered && (
          <Button variant="ghost" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </div>
      <div className="crm-card table-card">
        {error && (
          <p role="alert" className="crm-error crm-empty">
            {error}
          </p>
        )}
        {items === null && !error && <p className="crm-empty">Loading projects…</p>}
        {items?.length === 0 && (
          <p className="crm-empty">
            {filtered ? (
              'No projects match these filters.'
            ) : (
              <>
                No projects yet. <Link to="/enquiries">Confirm a deal on an enquiry</Link>, or
                choose New project for a booking without one.
              </>
            )}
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
              {
                key: 'client',
                header: 'Client',
                phone: false,
                cell: (project) => project.client?.name ?? '–',
              },
              {
                key: 'date',
                header: 'Wedding',
                cell: (project) =>
                  project.weddingDate ? formatCalendarDay(project.weddingDate) : '–',
              },
              {
                key: 'paid',
                header: 'Paid',
                cell: (project) =>
                  project.isImported
                    ? '–'
                    : `${formatRupees(project.paidPaise)} of ${formatRupees(project.totalPaise)}`,
              },
              {
                key: 'delivery',
                header: 'Delivery',
                cell: (project) => (
                  <StatusDot tone={DELIVERY_STATUS_TONES[project.deliveryStatus]}>
                    {DELIVERY_STATUS_LABELS[project.deliveryStatus]}
                  </StatusDot>
                ),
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
