// @vitest-environment jsdom
import { PRODUCT_NAME, type MeResponse } from '@shotroom/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { accentProblem } from './SettingsPage';
import { PoweredBy, StudioMark, accentStyle } from './StudioBrand';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = (role: 'OWNER' | 'MEMBER', logoUrl: string | null = null): MeResponse => ({
  user: { id: 'u1', name: 'Ana', email: 'ana@example.test' },
  studio: {
    id: 's1',
    name: 'Ana Studio',
    role,
    slug: 'rao-studio',
    displayName: 'Rao Studio',
    logoUrl,
    accentColor: null,
  },
});

/** The app against a fake API: /me answers with this person, every other screen with nothing. */
function renderApp(answer: MeResponse) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/me') return Response.json(answer);
      if (url === '/api/health/ready') {
        return Response.json({
          ok: true,
          checks: { database: { ok: true }, storage: { ok: true } },
        });
      }
      return Response.json({ error: 'not in this test' }, { status: 404 });
    }),
  );
  return render(
    <MemoryRouter initialEntries={['/team']}>
      <App />
    </MemoryRouter>,
  );
}

describe('the admin shell', () => {
  it('shows the studio in the header and the tab, and the product only in the footer', async () => {
    renderApp(me('OWNER', 'http://storage.test/brand/logo.webp'));
    const sidebar = await screen.findByRole('complementary');
    await waitFor(() => expect(within(sidebar).getByText('Rao Studio')).toBeTruthy());
    expect(document.title).toBe('Rao Studio');
    expect(sidebar.querySelector('img.studio-logo')?.getAttribute('src')).toBe(
      'http://storage.test/brand/logo.webp',
    );
    expect(within(sidebar).getByText(`Powered by ${PRODUCT_NAME}`).tagName).toBe('FOOTER');
    // The product's name is not the header: the studio's is.
    expect(sidebar.querySelector('.sidenav-brand')?.textContent).toBe('Rao Studio');
  });

  it('shows everyone the same six places, Settings included (read-only for members)', async () => {
    for (const role of ['OWNER', 'MEMBER'] as const) {
      renderApp(me(role));
      const side = await screen.findByRole('navigation', { name: 'Studio' });
      expect(
        within(side)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['Home', 'Enquiries', 'Projects', 'Clients', 'Team', 'Settings']);
      cleanup();
    }
  });

  it('gives the phone a bottom bar of Home, Enquiries, Projects, Team and More', async () => {
    renderApp(me('MEMBER'));
    const bar = await screen.findByRole('navigation', { name: 'Studio places' });
    expect(
      within(bar)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home', 'Enquiries', 'Projects', 'Team']);
    const more = within(bar).getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    await waitFor(() => expect(within(bar).getByRole('link', { name: 'Clients' })).toBeTruthy());
    expect(within(bar).getByRole('link', { name: 'Settings' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });
});

describe('StudioMark', () => {
  it('stands the first letter in for a missing logo', () => {
    render(<StudioMark name="rao studio" logoUrl={null} />);
    expect(screen.getByText('R').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('rao studio')).toBeTruthy();
  });
});

describe('PoweredBy', () => {
  it('names the product from the one constant', () => {
    render(<PoweredBy />);
    expect(screen.getByText(`Powered by ${PRODUCT_NAME}`)).toBeTruthy();
    expect(PRODUCT_NAME).toBe('Shootroom');
  });
});

describe('the accent', () => {
  it('is a CSS variable only when the studio set one', () => {
    expect(accentStyle('#1F4E79')).toEqual({ '--studio-accent': '#1F4E79' });
    expect(accentStyle(null)).toBeUndefined();
  });

  it('is refused on screen, with the ratio, when white text would be hard to read', () => {
    expect(accentProblem('#F5C518')).toMatch(/1\.63:1.*at least 4\.5:1/);
    expect(accentProblem('#1F4E79')).toBeNull();
    expect(accentProblem('blue')).toMatch(/six digits/);
    expect(accentProblem('')).toBeNull();
  });
});
