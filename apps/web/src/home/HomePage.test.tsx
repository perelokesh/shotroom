// @vitest-environment jsdom
import { SETUP_STEPS, type HomeEvent, type HomeResponse } from '@shotroom/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getHome, localToday } from './api';
import { HomePage, byWeek } from './HomePage';

afterEach(cleanup);

const PROJECT = { id: '0198f0e0-1234-7abc-8def-000000000001', name: 'Priya & Arjun' };

const empty: HomeResponse = {
  today: '2027-02-14',
  tomorrow: { count: 0, items: [] },
  payments: { available: false, count: 0, items: [] },
  upcoming: { count: 0, items: [] },
  waiting: { count: 0, items: [] },
  setup: { done: false, steps: SETUP_STEPS.map((step) => ({ step, done: false })) },
  activity: { count: 0, items: [] },
};
const allSet = { done: true, steps: SETUP_STEPS.map((step) => ({ step, done: true })) };

/** A fetch that answers every request with this Home, and counts them. */
function serve(home: HomeResponse) {
  const fetchApi = vi.fn(
    async () =>
      new Response(JSON.stringify(home), { headers: { 'content-type': 'application/json' } }),
  );
  // Stable, as the real one is: a new function each render would load Home again.
  const load: typeof getHome = (options) => getHome(options, fetchApi as typeof fetch);
  return { fetchApi, load };
}

function show(home: HomeResponse) {
  const { fetchApi, load } = serve(home);
  render(
    <MemoryRouter>
      <HomePage onSessionEnded={() => {}} load={load} />
    </MemoryRouter>,
  );
  return fetchApi;
}

const section = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) });

describe('HomePage', () => {
  it('loads everything in one request, for today in India', async () => {
    const fetchApi = show(empty);
    await screen.findByText('Nothing booked for tomorrow.');
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(String((fetchApi.mock.calls[0] as unknown[])[0])).toMatch(
      /^\/api\/home\?today=\d{4}-\d{2}-\d{2}$/,
    );
  });

  it('asks once even when React mounts the page twice, as it does in development', async () => {
    const { fetchApi, load } = serve(empty);
    render(
      <StrictMode>
        <MemoryRouter>
          <HomePage onSessionEnded={() => {}} load={load} />
        </MemoryRouter>
      </StrictMode>,
    );
    await screen.findByText('Nothing booked for tomorrow.');
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it('a new studio sees each section with 0, a link to the full list and a hint', async () => {
    show(empty);
    await screen.findByText('Nothing booked for tomorrow.');
    for (const [name, hint, link] of [
      ['Tomorrow', 'Nothing booked for tomorrow.', 'All projects'],
      ['Coming up', 'Nothing else booked in the next two weeks.', 'All projects'],
      [
        'Waiting for you',
        'Nothing waiting. Replies, uploads and links are up to date.',
        'Enquiries',
      ],
      ['Recent activity', /^Nothing yet\./, 'All activity'],
    ] as const) {
      const card = section(name);
      expect(within(card).getByRole('heading').textContent).toBe(`${name} 0`);
      expect(within(card).getByText(hint)).toBeTruthy();
      expect(within(card).getByRole('link', { name: link })).toBeTruthy();
    }
  });

  it('says payments start with the next update, with no count or amounts', async () => {
    show(empty);
    const card = await screen.findByRole('region', { name: 'Payments due' });
    expect(card.textContent).toBe('Payments duePayments start with the next update');
  });

  it('shows tomorrow’s team with roles and clashes, and how many are not listed', async () => {
    const sangeet = {
      id: '0198f0e0-1234-7abc-8def-0000000000e1',
      name: 'Sangeet',
      dateFrom: '2027-02-15',
      dateTo: '2027-02-15',
      startTime: '19:00',
      venue: 'Jaipur',
      project: PROJECT,
      photographers: [
        { id: '0198f0e0-1234-7abc-8def-0000000000f1', name: 'Arjun', role: 'LEAD' as const },
      ],
      clashes: [
        {
          photographer: { id: '0198f0e0-1234-7abc-8def-0000000000f1', name: 'Arjun' },
          event: { id: '0198f0e0-1234-7abc-8def-0000000000e2', name: 'Mehndi' },
          project: PROJECT,
        },
      ],
    };
    show({ ...empty, tomorrow: { count: 12, items: [sangeet] } });
    const card = await screen.findByRole('region', { name: /^Tomorrow/ });
    expect(within(card).getByRole('heading').textContent).toBe('Tomorrow 12');
    expect(within(card).getByRole('link', { name: 'Sangeet' }).getAttribute('href')).toBe(
      `/projects/${PROJECT.id}/events/${sangeet.id}`,
    );
    expect(within(card).getByRole('list', { name: 'Photographers for Sangeet' }).textContent).toBe(
      'Arjun, Lead',
    );
    expect(card.textContent).toContain('Arjun is also on Mehndi (Priya & Arjun)');
    expect(card.textContent).toContain('Showing 1 of 12.');
  });
});

describe('Home setup checklist', () => {
  it('a new studio sees the five steps, each a link to where it is done', async () => {
    show(empty);
    const card = await screen.findByRole('region', { name: /^Get started/ });
    expect(within(card).getByRole('heading').textContent).toBe('Get started 0 of 5');
    expect(
      within(card).getByRole('link', { name: 'Add someone to your team' }).getAttribute('href'),
    ).toBe('/team');
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
  });

  it('is hidden once all five are done', async () => {
    show({ ...empty, setup: allSet });
    await screen.findByText('Nothing booked for tomorrow.');
    expect(screen.queryByRole('region', { name: /^Get started/ })).toBeNull();
  });
});

describe('Home waiting list', () => {
  it('lists a delivery that is past due', async () => {
    show({
      ...empty,
      waiting: {
        count: 1,
        items: [
          {
            kind: 'delivery-due',
            project: {
              ...PROJECT,
              deliveryDueDate: '2027-02-13',
              deliveryStatus: 'PHOTOS_IN',
            },
          },
        ],
      },
    });
    const card = await screen.findByRole('region', { name: /^Waiting for you/ });
    expect(within(card).getByRole('link', { name: PROJECT.name }).getAttribute('href')).toBe(
      `/projects/${PROJECT.id}`,
    );
    expect(card.textContent).toContain(
      'Photos were due 13 Feb 2027. Photos in, not delivered yet.',
    );
  });
});

describe('localToday', () => {
  it('is the day in India: 18:29:59 UTC is still the 14th, 18:30 UTC is the 15th', () => {
    expect(localToday(new Date('2027-02-14T18:29:59Z'))).toBe('2027-02-14');
    expect(localToday(new Date('2027-02-14T18:30:00Z'))).toBe('2027-02-15');
  });
});

describe('byWeek', () => {
  const event = (id: string, dateFrom: string): HomeEvent => ({
    id,
    name: id,
    dateFrom,
    dateTo: dateFrom,
    startTime: null,
    venue: null,
    project: PROJECT,
    photographers: [],
    clashes: [],
  });

  it('groups the next 14 days by the week (from Monday) they start in', () => {
    // 2027-02-14 is a Sunday.
    const weeks = byWeek(
      [
        event('a', '2027-02-14'),
        event('b', '2027-02-16'),
        event('c', '2027-02-20'),
        event('d', '2027-02-24'),
      ],
      '2027-02-14',
    );
    expect(weeks.map((week) => [week.label, week.events.map((item) => item.id)])).toEqual([
      ['This week', ['a']],
      ['Next week', ['b', 'c']],
      ['Week of 22 Feb 2027', ['d']],
    ]);
  });
});
