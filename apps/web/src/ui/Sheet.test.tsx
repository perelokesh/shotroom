// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from './Sheet';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.className = '';
});

const narrow = (matches: boolean) =>
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches })),
  );

describe('Sheet', () => {
  it('on a phone or tablet, holds the page still while open and closes from the backdrop', async () => {
    narrow(true);
    const onClose = vi.fn();
    const { container, unmount } = render(
      <Sheet onClose={onClose}>
        <aside className="ui-sheet">Details</aside>
      </Sheet>,
    );
    expect(document.body.classList.contains('ui-sheet-open')).toBe(true);
    await userEvent.setup().click(container.querySelector('.ui-sheet-backdrop')!);
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(document.body.classList.contains('ui-sheet-open')).toBe(false);
  });

  it('on a desktop, leaves the page scrolling: the panel is a side column there', () => {
    narrow(false);
    render(
      <Sheet onClose={() => {}}>
        <aside className="ui-sheet">Details</aside>
      </Sheet>,
    );
    expect(document.body.classList.contains('ui-sheet-open')).toBe(false);
  });
});
