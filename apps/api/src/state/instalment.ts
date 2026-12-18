// Instalment.status: PENDING -> PART_PAID -> PAID (payments, Stage 4A); PENDING or PART_PAID ->
// CANCELLED while nothing of the project is PAID. OVERDUE is worked out, never stored.
import type { InstalmentStatus } from '@shotroom/shared';
import { IllegalMove } from './common';

const MOVES: Record<InstalmentStatus, readonly InstalmentStatus[]> = {
  PENDING: ['PART_PAID', 'PAID', 'CANCELLED'],
  PART_PAID: ['PAID', 'CANCELLED'],
  PAID: [],
  CANCELLED: [],
};

export function moveInstalment(
  from: InstalmentStatus,
  to: InstalmentStatus,
  context: { projectHasPaid: boolean },
): InstalmentStatus {
  if (!MOVES[from].includes(to)) {
    throw new IllegalMove(
      `An instalment that is ${from.toLowerCase()} cannot become ${to.toLowerCase()}.`,
    );
  }
  if (to === 'CANCELLED' && context.projectHasPaid) {
    throw new IllegalMove(
      'An instalment of this project is paid, so the plan cannot be cancelled.',
    );
  }
  return to;
}

/** Due before `today` (IST) and not paid or cancelled. */
export function isOverdue(
  instalment: { dueDate: string; status: InstalmentStatus },
  today: string,
): boolean {
  return (
    instalment.dueDate < today && instalment.status !== 'PAID' && instalment.status !== 'CANCELLED'
  );
}

/** The plan can be replaced while every instalment is PENDING (or CANCELLED). */
export const planIsOpen = (statuses: InstalmentStatus[]) =>
  statuses.every((status) => status === 'PENDING' || status === 'CANCELLED');
