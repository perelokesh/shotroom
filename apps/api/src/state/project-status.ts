// Project.status. CONFIRMED -> COMPLETED, by the owner, once the photos are delivered. CANCELLED is
// reserved (MVP 1 has no cancellation), so nothing moves to it.
import type { DeliveryStatus, ProjectStatus } from '@shotroom/shared';
import { IllegalMove, type Mover } from './common';

export function moveProjectStatus(
  from: ProjectStatus,
  to: ProjectStatus,
  context: { by: Mover; deliveryStatus: DeliveryStatus },
): ProjectStatus {
  if (from === to) return to;
  if (to === 'CANCELLED') throw new IllegalMove('Projects cannot be cancelled yet.');
  if (from !== 'CONFIRMED' || to !== 'COMPLETED') {
    throw new IllegalMove('A completed project stays completed.');
  }
  if (context.by !== 'owner') {
    throw new IllegalMove('Only the studio owner can complete a project.', 403);
  }
  if (context.deliveryStatus !== 'DELIVERED') {
    throw new IllegalMove('Mark the photos delivered before completing the project.');
  }
  return to;
}
