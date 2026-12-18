// @vitest-environment jsdom
import { CONFLICT_MESSAGE, type ProjectDetail } from '@shotroom/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsCard } from './ProjectPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const project: ProjectDetail = {
  id: '6f1c2b1e-0000-4000-8000-0000000000aa',
  name: 'Ananya wedding',
  status: 'CONFIRMED',
  deliveryStatus: 'AWAITING_EVENT',
  deliveryDueDate: null,
  weddingDate: '2027-02-14',
  totalPaise: 30000000,
  paidPaise: 0,
  retainUntil: null,
  notes: null,
  client: null,
  isImported: false,
  enquiryId: null,
  version: 3,
  createdAt: '2026-12-17T10:00:00.000Z',
  updatedAt: '2026-12-17T10:00:00.000Z',
  events: [],
  instalments: [],
};

function renderCard(answer: () => Response) {
  const fetchApi = vi.fn(async () => answer());
  vi.stubGlobal('fetch', fetchApi);
  const onChanged = vi.fn();
  render(
    <MemoryRouter>
      <DetailsCard project={project} onChanged={onChanged} onSessionEnded={() => {}} />
    </MemoryRouter>,
  );
  return { fetchApi, onChanged };
}

describe('Edit details on a project', () => {
  it('sends the version it read with the changes', async () => {
    const user = userEvent.setup();
    const { fetchApi, onChanged } = renderCard(() =>
      Response.json({ project: { ...project, name: 'Ananya and Rohan', version: 4 } }),
    );
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const name = screen.getByLabelText('Project name');
    await user.clear(name);
    await user.type(name, 'Ananya and Rohan');
    await user.click(screen.getByRole('button', { name: 'Save details' }));

    const [, init] = fetchApi.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toMatchObject({
      version: 3,
      name: 'Ananya and Rohan',
      weddingDate: '2027-02-14',
    });
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ version: 4 }));
  });

  it('keeps what was typed and says to reload when someone saved first', async () => {
    const user = userEvent.setup();
    renderCard(() =>
      Response.json({ error: 'VERSION_CONFLICT', current: { project } }, { status: 409 }),
    );
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await user.type(screen.getByLabelText('Notes'), 'Mehndi moved to Friday');
    await user.click(screen.getByRole('button', { name: 'Save details' }));
    expect((await screen.findByRole('alert')).textContent).toBe(CONFLICT_MESSAGE);
    expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe(
      'Mehndi moved to Friday',
    );
  });
});
