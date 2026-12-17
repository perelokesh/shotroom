import type { ActivityItem } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import { activityTarget, describeActivity } from './describe';

const PROJECT = { id: 'p1', name: 'Priya & Arjun, Wedding', deleted: false };
const base = {
  id: 'a1',
  createdAt: '2026-12-17T10:00:00.000Z',
  count: 1,
  actor: { id: 'u1', name: 'Ravi' },
  project: PROJECT,
  event: null,
};

describe('describeActivity', () => {
  it('says each kind in words, with who did it', () => {
    expect(
      describeActivity({
        ...base,
        kind: 'deal.confirmed',
        payload: { enquiryId: 'e1', clientName: 'Priya & Arjun' },
      }),
    ).toBe('Ravi confirmed the deal with Priya & Arjun');
    expect(
      describeActivity({
        ...base,
        kind: 'event.added',
        event: { id: 'v1', name: 'Haldi', deleted: false },
        payload: { name: 'Haldi' },
      }),
    ).toBe('Ravi added the event Haldi');
    expect(describeActivity({ ...base, kind: 'photos.uploaded', count: 120, payload: {} })).toBe(
      'Ravi uploaded 120 photos',
    );
    expect(describeActivity({ ...base, kind: 'photos.uploaded', count: 1, payload: {} })).toBe(
      'Ravi uploaded 1 photo',
    );
    expect(
      describeActivity({
        ...base,
        kind: 'share.created',
        payload: { shareLinkId: 's1', name: 'Wedding picks', photoCount: 40 },
      }),
    ).toBe('Ravi made the share link "Wedding picks" with 40 photos');
  });

  it('says "Someone" when the account is gone', () => {
    expect(describeActivity({ ...base, actor: null, kind: 'photos.uploaded', payload: {} })).toBe(
      'Someone uploaded 1 photo',
    );
  });
});

describe('activityTarget', () => {
  const event = (deleted: boolean): ActivityItem => ({
    ...base,
    kind: 'event.added',
    event: { id: 'v1', name: 'Haldi', deleted },
    payload: { name: 'Haldi' },
  });

  it('leads to the event on its project page', () => {
    expect(activityTarget(event(false))).toEqual({
      to: '/projects/p1?event=v1',
      label: 'Haldi, Priya & Arjun, Wedding',
    });
  });

  it('leads to the project when the event was deleted, and nowhere when the project was', () => {
    expect(activityTarget(event(true))).toEqual({ to: '/projects/p1', label: PROJECT.name });
    expect(activityTarget({ ...event(false), project: { ...PROJECT, deleted: true } })).toBeNull();
    expect(activityTarget({ ...event(false), project: null })).toBeNull();
  });
});
