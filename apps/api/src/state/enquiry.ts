// Enquiry.status. NEW <-> TALKING; NEW or TALKING -> NOT_BOOKED (with a reason); NOT_BOOKED -> NEW
// (reopened). BOOKED only by converting, from any status but BOOKED. BOOKED is final.
import type { EnquiryStatus } from '@shotroom/shared';
import { IllegalMove } from './common';

const BY_HAND: Record<EnquiryStatus, readonly EnquiryStatus[]> = {
  NEW: ['TALKING', 'NOT_BOOKED'],
  TALKING: ['NEW', 'NOT_BOOKED'],
  NOT_BOOKED: ['NEW'],
  BOOKED: [],
};

/** The statuses the studio may move an enquiry to from `from`, by hand. */
export const enquiryMovesFrom = (from: EnquiryStatus) => BY_HAND[from];

/**
 * Checks a move by hand and returns what to write: the status, and the lost reason (kept only
 * for NOT_BOOKED).
 */
export function moveEnquiry(
  from: EnquiryStatus,
  to: EnquiryStatus,
  lostReason: string | null = null,
): { status: EnquiryStatus; lostReason: string | null } {
  if (from === 'BOOKED')
    throw new IllegalMove('This enquiry is booked. Change its project instead.');
  if (to === 'BOOKED') {
    throw new IllegalMove('An enquiry is booked by confirming the deal, not by its status.');
  }
  if (!BY_HAND[from].includes(to)) {
    throw new IllegalMove(`An enquiry that is ${words(from)} cannot become ${words(to)}.`);
  }
  if (to === 'NOT_BOOKED' && !lostReason) {
    throw new IllegalMove('Say why it was not booked.');
  }
  return { status: to, lostReason: to === 'NOT_BOOKED' ? lostReason : null };
}

/** Converting books the enquiry: allowed from every status but BOOKED. */
export function bookEnquiry(from: EnquiryStatus): EnquiryStatus {
  if (from === 'BOOKED') throw new IllegalMove('This enquiry is already booked as a project.');
  return 'BOOKED';
}

function words(status: EnquiryStatus): string {
  return { NEW: 'new', TALKING: 'talking', BOOKED: 'booked', NOT_BOOKED: 'not booked' }[status];
}
