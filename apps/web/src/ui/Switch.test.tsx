// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Switch } from './Switch';

afterEach(cleanup);

function Controlled({ start }: { start: boolean }) {
  const [checked, setChecked] = useState(start);
  return <Switch checked={checked} onChange={setChecked} label="Arjun can be booked" />;
}

describe('Switch', () => {
  it('is a real button with role switch, a name and aria-checked', () => {
    render(<Controlled start />);
    const control = screen.getByRole('switch', { name: 'Arjun can be booked' });
    expect(control.tagName).toBe('BUTTON');
    expect(control).toHaveProperty('type', 'button');
    expect(control.getAttribute('aria-checked')).toBe('true');
  });

  it('turns off and on with a click', async () => {
    const user = userEvent.setup();
    render(<Controlled start />);
    const control = screen.getByRole('switch');
    await user.click(control);
    expect(control.getAttribute('aria-checked')).toBe('false');
    await user.click(control);
    expect(control.getAttribute('aria-checked')).toBe('true');
  });

  it('is reached with Tab and flipped with Space and Enter', async () => {
    const user = userEvent.setup();
    render(<Controlled start={false} />);
    await user.tab();
    const control = screen.getByRole('switch', { checked: false });
    expect(document.activeElement).toBe(control);
    await user.keyboard(' ');
    expect(control.getAttribute('aria-checked')).toBe('true');
    await user.keyboard('{Enter}');
    expect(control.getAttribute('aria-checked')).toBe('false');
  });

  it('does nothing while disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked onChange={onChange} label="Reminders" disabled />);
    await user.click(screen.getByRole('switch', { name: 'Reminders' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
