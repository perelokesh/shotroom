// How long a project's photos are kept: 30 days after its last event's last day (IST). Worked out
// again whenever its events change. Turning projects read-only after that day is Stage 2B.
import type { Tx } from './activity';

/** Days a project is kept after its last event. */
export const RETENTION_DAYS = 30;

/** Sets Project.retainUntil from its scheduled, live, dated events (null when there are none). */
export async function refreshRetention(
  tx: Pick<Tx, 'event' | 'project'>,
  companyId: string,
  projectId: string,
): Promise<void> {
  const last = await tx.event.aggregate({
    where: { companyId, projectId, deletedAt: null, status: 'SCHEDULED', dateTo: { not: null } },
    _max: { dateTo: true },
  });
  const lastDay = last._max.dateTo;
  const retainUntil = lastDay ? new Date(lastDay.getTime() + RETENTION_DAYS * 86_400_000) : null;
  await tx.project.updateMany({ where: { id: projectId, companyId }, data: { retainUntil } });
}
