import {
  activityKindSchema,
  type ActivityItem,
  type ActivityKind,
  type Project,
} from '@shotroom/shared';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCursorList } from '../api/useCursorList';
import { listAllProjects } from '../crm/projectsApi';
import { Button } from '../ui/Button';
import { SelectField } from '../ui/FormField';
import { listActivity } from './api';
import { ACTIVITY_KIND_LABELS, activityTarget, describeActivity, formatWhen } from './describe';

/**
 * What happened in the studio, newest first: deals confirmed, events added, photos uploaded and share
 * links made. The filters live in the address (?projectId=&kind=), so a filtered view can be linked to.
 */
export function ActivityPage({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [params, setParams] = useSearchParams();
  const projectId = params.get('projectId');
  const kindParam = activityKindSchema.safeParse(params.get('kind'));
  const kind = kindParam.success ? kindParam.data : null;
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    // The filter still works without the list; it just cannot offer names.
    listAllProjects(controller.signal)
      .then(setProjects)
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const { items, error, nextCursor, loadingMore, loadMore, sentinel } = useCursorList<ActivityItem>(
    {
      key: `${projectId ?? ''}|${kind ?? ''}`,
      load: (cursor, signal) => listActivity({ projectId, kind, cursor, signal }),
      idOf: (item) => item.id,
      onSessionEnded,
      fallback: 'Could not load the activity.',
    },
  );

  function filter(name: 'projectId' | 'kind', value: string) {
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

  const filtered = projectId !== null || kind !== null;

  return (
    <section className="crm" aria-labelledby="activity-heading">
      <header className="crm-header">
        <div>
          <h1 id="activity-heading">Activity</h1>
          <p>What your studio did, newest first.</p>
        </div>
      </header>
      <div className="crm-filters activity-filters">
        <SelectField
          label="Project"
          value={projectId ?? ''}
          onChange={(event) => filter('projectId', event.target.value)}
        >
          <option value="">All projects</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="What"
          value={kind ?? ''}
          onChange={(event) => filter('kind', event.target.value)}
        >
          <option value="">Everything</option>
          {(Object.keys(ACTIVITY_KIND_LABELS) as ActivityKind[]).map((value) => (
            <option key={value} value={value}>
              {ACTIVITY_KIND_LABELS[value]}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="crm-card">
        {error && (
          <p role="alert" className="crm-error crm-empty">
            {error}
          </p>
        )}
        {items === null && !error && <p className="crm-empty">Loading activity…</p>}
        {items?.length === 0 && (
          <p className="crm-empty">
            {filtered
              ? 'Nothing matches these filters yet.'
              : 'Nothing yet. Confirm a deal, add an event, upload photos or make a share link, and it shows here.'}
          </p>
        )}
        {items && items.length > 0 && (
          <ol className="activity-list" aria-label="Activity, newest first">
            {items.map((item) => (
              <ActivityLine key={item.id} item={item} />
            ))}
          </ol>
        )}
        <div ref={sentinel} />
      </div>
      {nextCursor && (
        <p>
          <Button variant="ghost" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Show more'}
          </Button>
        </p>
      )}
    </section>
  );
}

export function ActivityLine({ item }: { item: ActivityItem }) {
  const target = activityTarget(item);
  return (
    <li className="activity-line">
      <time dateTime={item.createdAt} className="crm-k">
        {formatWhen(item.createdAt)}
      </time>
      <span>{describeActivity(item)}</span>
      {target ? (
        <Link className="text-link" to={target.to}>
          {target.label}
        </Link>
      ) : (
        item.project && <span className="crm-k">{item.project.name} (deleted)</span>
      )}
    </li>
  );
}
