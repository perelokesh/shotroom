// @vitest-environment jsdom
import type { StudioProfile } from '@shotroom/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const profile = (change: Partial<StudioProfile> = {}): StudioProfile => ({
  slug: 'rao-studio',
  displayName: 'Rao Studio',
  tagline: null,
  accentColor: null,
  suggestedAccent: '#8A6A00',
  logoUrl: 'http://storage.test/brand/logo.webp',
  logoProcessing: false,
  contactEmail: null,
  contactPhone: null,
  website: null,
  ...change,
});

function renderSettings(answer: StudioProfile) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ profile: answer })),
  );
  render(<SettingsPage isOwner onSessionEnded={() => {}} onSaved={() => {}} />);
}

describe('the accent suggested from the logo', () => {
  it('is offered, previewed while no accent is set, and filled in on request', async () => {
    const user = userEvent.setup();
    renderSettings(profile());
    expect(await screen.findByText('From your logo: #8A6A00')).toBeTruthy();
    expect(screen.getByText(/Accent #8A6A00 \(from your logo\)/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Use this colour' }));
    expect(
      (screen.getByLabelText('Accent colour', { exact: true }) as HTMLInputElement).value,
    ).toBe('#8A6A00');
    // Once it is the chosen colour, it is not offered again.
    expect(screen.queryByRole('button', { name: 'Use this colour' })).toBeNull();
  });

  it('is not offered without one', async () => {
    renderSettings(profile({ suggestedAccent: null, logoUrl: null }));
    await screen.findByRole('heading', { name: 'Settings', level: 1 });
    expect(screen.queryByText(/From your logo/)).toBeNull();
  });
});
