// @vitest-environment jsdom
import type { LibraryPhoto } from '@shotroom/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { PhotoDialog } from './PhotoDialog';

// jsdom has <dialog> without its modal methods.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

afterEach(cleanup);

const photo: LibraryPhoto = {
  id: 'img-1',
  originalFilename: '7192_page-0001.jpg',
  kind: 'JPEG',
  status: 'UPLOADED',
  bytes: 42189,
  createdAt: '2026-12-17T10:00:00.000Z',
  previewState: 'READY',
  width: 207,
  height: 266,
  takenAt: null,
  sha256: 'd5e098a6389b41d3f658dec334893d46a2dfb9df69a95915f979a403aab01874',
  thumbnailUrl: 'http://storage.test/img-1/t.webp',
  previewUrl: 'http://storage.test/img-1/p.webp',
  problem: null,
  duplicateOf: null,
  tags: [],
  project: { id: 'p1', name: 'Wedding' },
  eventId: null,
  deletedAt: null,
};

describe('PhotoDialog', () => {
  it('keeps the details behind the details button, and a click keeps them open', async () => {
    render(<PhotoDialog photos={[photo]} index={0} onMove={() => {}} onClose={() => {}} />);
    const button = screen.getByRole('button', { name: 'Photo details' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    // The details are in the page, but shown only on hover, keyboard focus or a click.
    expect(document.querySelector('.photo-info')?.hasAttribute('data-open')).toBe(false);
    expect(screen.getByText('207 × 266')).toBeTruthy();

    await userEvent.setup().click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.photo-info')?.hasAttribute('data-open')).toBe(true);
  });
});
