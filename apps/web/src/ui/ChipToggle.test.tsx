// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChipToggle } from './ChipToggle';

afterEach(cleanup);

function Controlled({ start = false }: { start?: boolean }) {
  const [pressed, setPressed] = useState(start);
  return (
    <ChipToggle pressed={pressed} onChange={setPressed}>
      Arjun
    </ChipToggle>
  );
}

describe('ChipToggle', () => {
  it('is a real button that says whether it is pressed', () => {
    render(<Controlled />);
    const chip = screen.getByRole('button', { name: 'Arjun' });
    expect(chip.tagName).toBe('BUTTON');
    expect(chip).toHaveProperty('type', 'button');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
  });

  it('flips on click', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const chip = screen.getByRole('button', { name: 'Arjun' });
    await user.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    await user.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
  });

  it('is reached with Tab and flipped with Space and Enter', async () => {
    const user = userEvent.setup();
    render(<Controlled start />);
    await user.tab();
    const chip = screen.getByRole('button', { name: 'Arjun', pressed: true });
    expect(document.activeElement).toBe(chip);
    await user.keyboard(' ');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    await user.keyboard('{Enter}');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
  });

  it('reports the new state, and nothing while disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <ChipToggle pressed={false} onChange={onChange}>
        Dev
      </ChipToggle>,
    );
    await user.click(screen.getByRole('button', { name: 'Dev' }));
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(
      <ChipToggle pressed={false} onChange={onChange} disabled>
        Dev
      </ChipToggle>,
    );
    await user.click(screen.getByRole('button', { name: 'Dev' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
