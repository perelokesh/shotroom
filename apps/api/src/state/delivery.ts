// Project.deliveryStatus: AWAITING_EVENT -> PHOTOS_IN -> GALLERY_SENT -> DELIVERED, forward only.
// The system sets PHOTOS_IN (photos arrived) and GALLERY_SENT (a live share link); the studio sets
// DELIVERED. Going back is for the owner only, with a reason.
import { DELIVERY_STATUSES, type DeliveryStatus } from '@shotroom/shared';
import { IllegalMove, type Mover } from './common';

const rank = (status: DeliveryStatus) => DELIVERY_STATUSES.indexOf(status);

/** True when `to` comes after `from`. */
export const isForward = (from: DeliveryStatus, to: DeliveryStatus) => rank(to) > rank(from);

/** What the system may move to: the first three steps, never DELIVERED. */
const SYSTEM_STEPS: readonly DeliveryStatus[] = ['PHOTOS_IN', 'GALLERY_SENT'];

export function moveDelivery(
  from: DeliveryStatus,
  to: DeliveryStatus,
  context: { by: Mover; reason?: string | null },
): DeliveryStatus {
  if (from === to) throw new IllegalMove('The photos are already at that step.');
  if (isForward(from, to)) {
    if (context.by === 'system') {
      if (!SYSTEM_STEPS.includes(to))
        throw new IllegalMove('Only the studio marks photos delivered.');
      return to;
    }
    if (to !== 'DELIVERED') {
      throw new IllegalMove(
        'Photos in and gallery sent follow from uploads and share links. Mark them delivered when they are.',
      );
    }
    return to;
  }
  if (context.by !== 'owner') {
    throw new IllegalMove('Only the studio owner can move the delivery back.', 403);
  }
  if (!context.reason) throw new IllegalMove('Say why the delivery moves back.');
  return to;
}

/**
 * The system's moves: from the statuses `from` lists to `to`, never back. The where clause to
 * update with, so two writers at once cannot move a project backwards.
 */
export function systemAdvance(to: 'PHOTOS_IN' | 'GALLERY_SENT'): { in: DeliveryStatus[] } {
  return { in: DELIVERY_STATUSES.filter((status) => rank(status) < rank(to)) };
}
