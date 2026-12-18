// @vitest-environment jsdom
import type { Photographer } from '@shotroom/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CrewPicker,
  DoubleBookingWarning,
  emptyEventDraft,
  eventRequest,
  type Crew,
} from './EventFields';

afterEach(cleanup);

const person = (id: string, name: string, professions: Photographer['professions'] = []) => ({
  id,
  name,
  email: null,
  phone: null,
  professions,
  active: true,
  version: 1,
  createdAt: '2026-12-17T10:00:00.000Z',
});
const TEAM = [person('a', 'Arjun Nair', ['VIDEOGRAPHER']), person('d', 'Dev Sharma')];

function Picker({ onCrew }: { onCrew: (crew: Crew) => void }) {
  const [crew, setCrew] = useState<Crew>(new Map());
  return (
    <MemoryRouter>
      <CrewPicker
        id="crew"
        team={TEAM}
        crew={crew}
        onChange={(next) => {
          setCrew(next);
          onCrew(next);
        }}
      />
    </MemoryRouter>
  );
}

describe('CrewPicker', () => {
  it('asks for the role of each person chosen: the first leads, the next second-shoot', async () => {
    const user = userEvent.setup();
    const onCrew = vi.fn();
    render(<Picker onCrew={onCrew} />);
    expect(screen.queryByLabelText("Arjun Nair's role")).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Arjun Nair' }));
    await user.click(screen.getByRole('button', { name: 'Dev Sharma' }));
    expect(screen.getByLabelText("Arjun Nair's role")).toHaveProperty('value', 'LEAD');
    expect(screen.getByLabelText("Dev Sharma's role")).toHaveProperty('value', 'SECOND_SHOOTER');
    expect(screen.getByText('2 chosen. Clients do not see the crew.')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Dev Sharma's role"), 'Assistant');
    const last = onCrew.mock.calls.at(-1)![0] as Crew;
    expect(
      eventRequest({ ...emptyEventDraft({ name: 'Haldi' }), crew: last }, TEAM).photographers,
    ).toEqual([
      { photographerId: 'a', role: 'LEAD' },
      { photographerId: 'd', role: 'ASSISTANT' },
    ]);

    // Taking someone off drops their role field too.
    await user.click(screen.getByRole('button', { name: 'Arjun Nair' }));
    expect(screen.queryByLabelText("Arjun Nair's role")).toBeNull();
  });
});

describe('DoubleBookingWarning', () => {
  const clashes = [
    {
      photographer: { id: 'a', name: 'Arjun Nair' },
      event: { id: 'e', name: 'Sangeet', dateFrom: '2027-02-14', dateTo: '2027-02-15' },
      project: { id: 'p', name: 'Mehta wedding' },
    },
  ];

  it('says who is booked where, takes focus, and offers Add anyway or Cancel', async () => {
    const user = userEvent.setup();
    const onAddAnyway = vi.fn();
    const onCancel = vi.fn();
    render(
      <DoubleBookingWarning
        clashes={clashes}
        busy={false}
        onAddAnyway={onAddAnyway}
        onCancel={onCancel}
      />,
    );
    const warning = screen.getByRole('alertdialog', { name: 'Already booked those days' });
    expect(document.activeElement).toBe(warning);
    expect(warning.textContent).toContain('Arjun Nair is on Sangeet (Mehta wedding)');

    await user.click(screen.getByRole('button', { name: 'Add anyway' }));
    expect(onAddAnyway).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('Escape cancels it, and does not reach the page (which would close the panel)', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const page = vi.fn();
    const listener = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) page();
    };
    document.addEventListener('keydown', listener);
    render(
      <DoubleBookingWarning
        clashes={clashes}
        busy={false}
        onAddAnyway={vi.fn()}
        onCancel={onCancel}
      />,
    );
    await user.keyboard('{Escape}');
    document.removeEventListener('keydown', listener);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(page).not.toHaveBeenCalled();
  });
});

describe('eventRequest', () => {
  it('sends a one-day event when the last day is empty, and no days when the first is empty', () => {
    expect(
      eventRequest(emptyEventDraft({ name: 'Haldi', dateFrom: '2027-02-13' }), []),
    ).toMatchObject({ dateFrom: '2027-02-13', dateTo: '2027-02-13' });
    expect(
      eventRequest(emptyEventDraft({ name: 'Haldi', dateTo: '2027-02-13' }), []),
    ).toMatchObject({
      dateFrom: null,
      dateTo: null,
    });
  });
});
