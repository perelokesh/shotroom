// @vitest-environment jsdom
import type { Photographer } from '@shotroom/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamPage } from './TeamPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const priya: Photographer = {
  id: '6f1c2b1e-0000-4000-8000-000000000001',
  name: 'Priya Rao',
  email: null,
  phone: '+919820014471',
  professions: ['PHOTOGRAPHER'],
  active: true,
  version: 1,
  createdAt: '2026-12-17T10:00:00.000Z',
};

function renderTeam(isOwner: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [priya], nextCursor: null })),
  );
  render(
    <MemoryRouter>
      <TeamPage isOwner={isOwner} onSessionEnded={() => {}} />
    </MemoryRouter>,
  );
}

describe('TeamPage', () => {
  it('shows a member the team read-only, and says why', async () => {
    renderTeam(false);
    expect(await screen.findByRole('rowheader', { name: /Priya Rao/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add person' })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText('Only the studio owner can change the team.')).toBeTruthy();
  });

  it('gives the owner Add person, and one row per person that opens their page', async () => {
    renderTeam(true);
    expect(await screen.findByRole('button', { name: 'Open Priya Rao' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add person' })).toBeTruthy();
    expect(screen.queryByText('Only the studio owner can change the team.')).toBeNull();
    // Status is shown once, as a column; there is no second "Can be booked" control.
    expect(screen.queryByRole('columnheader', { name: 'Can be booked' })).toBeNull();
  });
});
