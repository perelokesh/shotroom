// The state helpers: every allowed move, every refused one, and who may make it.
import { describe, expect, it } from 'vitest';
import {
  IllegalMove,
  bookEnquiry,
  eventPhase,
  isForward,
  isOverdue,
  moveDelivery,
  moveEnquiry,
  moveEvent,
  moveInstalment,
  moveProjectStatus,
  planIsOpen,
  systemAdvance,
} from '.';

const refused = (move: () => unknown, statusCode: 403 | 409 = 409) => {
  try {
    move();
  } catch (error) {
    expect(error).toBeInstanceOf(IllegalMove);
    expect((error as IllegalMove).statusCode).toBe(statusCode);
    return;
  }
  throw new Error('the move was allowed');
};

describe('enquiry', () => {
  it.each([
    ['NEW', 'TALKING'],
    ['TALKING', 'NEW'],
    ['NOT_BOOKED', 'NEW'],
  ] as const)('moves %s to %s by hand, and drops any lost reason', (from, to) => {
    expect(moveEnquiry(from, to, 'stale reason')).toEqual({ status: to, lostReason: null });
  });

  it('moves to NOT_BOOKED only with a reason', () => {
    expect(moveEnquiry('TALKING', 'NOT_BOOKED', 'Budget')).toEqual({
      status: 'NOT_BOOKED',
      lostReason: 'Budget',
    });
    refused(() => moveEnquiry('NEW', 'NOT_BOOKED'));
  });

  it('never sets BOOKED by hand, and never leaves it', () => {
    refused(() => moveEnquiry('TALKING', 'BOOKED'));
    refused(() => moveEnquiry('BOOKED', 'NEW'));
    refused(() => moveEnquiry('NOT_BOOKED', 'TALKING'));
  });

  it('books from any open status, once', () => {
    expect(bookEnquiry('NEW')).toBe('BOOKED');
    expect(bookEnquiry('NOT_BOOKED')).toBe('BOOKED');
    refused(() => bookEnquiry('BOOKED'));
  });
});

describe('project status', () => {
  it('only the owner completes, and only a delivered project', () => {
    expect(
      moveProjectStatus('CONFIRMED', 'COMPLETED', { by: 'owner', deliveryStatus: 'DELIVERED' }),
    ).toBe('COMPLETED');
    refused(
      () =>
        moveProjectStatus('CONFIRMED', 'COMPLETED', { by: 'member', deliveryStatus: 'DELIVERED' }),
      403,
    );
    refused(() =>
      moveProjectStatus('CONFIRMED', 'COMPLETED', { by: 'owner', deliveryStatus: 'GALLERY_SENT' }),
    );
  });

  it('refuses cancelling (on hold for MVP 1) and reopening', () => {
    refused(() =>
      moveProjectStatus('CONFIRMED', 'CANCELLED', { by: 'owner', deliveryStatus: 'DELIVERED' }),
    );
    refused(() =>
      moveProjectStatus('COMPLETED', 'CONFIRMED', { by: 'owner', deliveryStatus: 'DELIVERED' }),
    );
  });
});

describe('delivery', () => {
  it('the system moves forward to photos in and gallery sent, never to delivered', () => {
    expect(moveDelivery('AWAITING_EVENT', 'PHOTOS_IN', { by: 'system' })).toBe('PHOTOS_IN');
    expect(moveDelivery('PHOTOS_IN', 'GALLERY_SENT', { by: 'system' })).toBe('GALLERY_SENT');
    refused(() => moveDelivery('GALLERY_SENT', 'DELIVERED', { by: 'system' }));
    expect(systemAdvance('GALLERY_SENT')).toEqual({ in: ['AWAITING_EVENT', 'PHOTOS_IN'] });
  });

  it('a member marks delivered, and nothing else forward', () => {
    expect(moveDelivery('GALLERY_SENT', 'DELIVERED', { by: 'member' })).toBe('DELIVERED');
    expect(moveDelivery('AWAITING_EVENT', 'DELIVERED', { by: 'member' })).toBe('DELIVERED');
    refused(() => moveDelivery('AWAITING_EVENT', 'PHOTOS_IN', { by: 'member' }));
  });

  it('only the owner moves back, with a reason', () => {
    refused(() => moveDelivery('DELIVERED', 'PHOTOS_IN', { by: 'member', reason: 'x' }), 403);
    refused(() => moveDelivery('DELIVERED', 'PHOTOS_IN', { by: 'owner' }));
    expect(moveDelivery('DELIVERED', 'PHOTOS_IN', { by: 'owner', reason: 'Re-edit' })).toBe(
      'PHOTOS_IN',
    );
    refused(() => moveDelivery('PHOTOS_IN', 'PHOTOS_IN', { by: 'owner' }));
    expect(isForward('PHOTOS_IN', 'DELIVERED')).toBe(true);
  });
});

describe('event', () => {
  it('cancels once, and a cancelled event stays cancelled', () => {
    expect(moveEvent('SCHEDULED', 'CANCELLED')).toBe('CANCELLED');
    refused(() => moveEvent('CANCELLED', 'SCHEDULED'));
  });

  it('tells where an event is in time, by its first and last day', () => {
    const today = '2027-02-14';
    expect(eventPhase({ dateFrom: null, dateTo: null }, today)).toBe('UNDATED');
    expect(eventPhase({ dateFrom: '2027-02-13', dateTo: '2027-02-15' }, today)).toBe('TODAY');
    expect(eventPhase({ dateFrom: '2027-02-12', dateTo: '2027-02-13' }, today)).toBe('PAST');
    expect(eventPhase({ dateFrom: '2027-02-15', dateTo: '2027-02-15' }, today)).toBe('UPCOMING');
  });
});

describe('instalment', () => {
  it('moves forward to part paid and paid; cancels only while nothing is paid', () => {
    expect(moveInstalment('PENDING', 'PART_PAID', { projectHasPaid: false })).toBe('PART_PAID');
    expect(moveInstalment('PART_PAID', 'PAID', { projectHasPaid: true })).toBe('PAID');
    refused(() => moveInstalment('PAID', 'PENDING', { projectHasPaid: true }));
    refused(() => moveInstalment('PENDING', 'CANCELLED', { projectHasPaid: true }));
    expect(moveInstalment('PENDING', 'CANCELLED', { projectHasPaid: false })).toBe('CANCELLED');
  });

  it('is overdue after its due day (IST) until paid or cancelled', () => {
    expect(isOverdue({ dueDate: '2027-02-13', status: 'PENDING' }, '2027-02-14')).toBe(true);
    expect(isOverdue({ dueDate: '2027-02-13', status: 'PART_PAID' }, '2027-02-14')).toBe(true);
    expect(isOverdue({ dueDate: '2027-02-14', status: 'PENDING' }, '2027-02-14')).toBe(false);
    expect(isOverdue({ dueDate: '2027-02-13', status: 'PAID' }, '2027-02-14')).toBe(false);
  });

  it('a plan can be replaced only while nothing is paid', () => {
    expect(planIsOpen(['PENDING', 'CANCELLED'])).toBe(true);
    expect(planIsOpen(['PENDING', 'PART_PAID'])).toBe(false);
  });
});
