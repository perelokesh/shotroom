import { expect, test, type Page } from '@playwright/test';
import { makeProject, signUpWithStudio } from './helpers';

test.use({ viewport: { width: 390, height: 844 } });

/** Nothing on the page is wider than the screen: no sideways scrolling. */
async function fitsTheScreen(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * At 390 px: the bottom bar replaces the side bar, More holds Clients, Settings and Sign out, and
 * Home, the lists and the project hub fit the screen.
 */
test('at 390 px the studio uses the bottom bar and every main screen fits', async ({ page }) => {
  await signUpWithStudio(page);
  const bar = page.getByRole('navigation', { name: 'Studio places' });
  await expect(bar).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Studio', exact: true })).toBeHidden();
  await expect(bar.getByRole('link')).toHaveText(['Home', 'Enquiries', 'Projects', 'Team']);

  // Home: the checklist, payments' empty line and the link to the activity log.
  await expect(page.getByRole('region', { name: /^Get started/ })).toBeVisible();
  await expect(page.getByText('Payments start with the next update')).toBeVisible();
  await fitsTheScreen(page);
  await page
    .getByRole('region', { name: /^Recent activity/ })
    .getByRole('link', { name: 'All activity' })
    .click();
  await expect(page).toHaveURL(/\/activity$/);

  for (const [name, heading] of [
    ['Enquiries', 'Enquiries'],
    ['Projects', 'Projects'],
    ['Team', 'Team'],
  ] as const) {
    await bar.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(bar.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    await fitsTheScreen(page);
  }

  // More: Clients, Settings and Sign out. Escape closes it.
  const more = bar.getByRole('button', { name: 'More' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(bar.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await bar.getByRole('link', { name: 'Clients' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
  await fitsTheScreen(page);

  // The project hub, each tab.
  const projectId = await makeProject(page, 'Priya & Arjun, Wedding');
  for (const tab of ['', '/events', '/payments', '/gallery', '/activity']) {
    await page.goto(`/projects/${projectId}${tab}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Priya & Arjun, Wedding' }),
    ).toBeVisible();
    await fitsTheScreen(page);
  }
});

/**
 * With real, long rows on every list (a team, enquiries, a booked project with an instalment plan,
 * a client): no page scrolls sideways at a phone, a tablet or a desktop width.
 */
test('with real rows, every main page fits a phone, a tablet and a desktop', async ({ page }) => {
  await signUpWithStudio(page);
  for (const name of ['Arjun Nair', 'Meera Krishnamurthy-Venkataraman']) {
    const made = await page.request.post('/api/team', {
      data: {
        name,
        phone: '+91 98200 14471',
        email: `${name.split(' ')[0]!.toLowerCase()}@long-studio-domain.example.test`,
        professions: ['PHOTOGRAPHER', 'VIDEOGRAPHER'],
      },
    });
    expect(made.status()).toBe(201);
  }
  let projectId = '';
  for (const name of ['Ananya Mehta', 'Siddharth Raghunathan-Iyer']) {
    const enquiry = await page.request.post('/api/enquiries', {
      data: {
        name,
        email: `${name.split(' ')[0]!.toLowerCase()}@example.test`,
        phone: '+91 98200 14471',
        requestedDates: '14, 15 and 16 February 2027, with a haldi the day before',
        location: 'Rambagh Palace, Bhawani Singh Road, Jaipur, Rajasthan',
        quoteAmountPaise: 35000000,
        followUpAt: '2027-01-05',
      },
    });
    expect(enquiry.status()).toBe(201);
    const { enquiry: made } = (await enquiry.json()) as { enquiry: { id: string } };
    if (projectId) continue;
    // The first one is booked, with three instalments.
    const converted = await page.request.post(`/api/enquiries/${made.id}/convert`, {
      data: {
        project: { name: `${name}, Wedding at Rambagh Palace`, totalPaise: 30000000 },
        instalments: [
          { number: 1, dueDate: '2027-01-10', amountPaise: 10000000 },
          { number: 2, dueDate: '2027-02-01', amountPaise: 10000000 },
          { number: 3, dueDate: '2027-03-15', amountPaise: 10000000 },
        ],
      },
    });
    expect(converted.status()).toBe(201);
    projectId = ((await converted.json()) as { project: { id: string } }).project.id;
  }

  const pages = [
    '/',
    '/enquiries',
    '/projects',
    '/clients',
    '/team',
    '/links',
    '/settings',
    `/projects/${projectId}`,
    `/projects/${projectId}/payments`,
    `/projects/${projectId}/events`,
  ];
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const path of pages) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      await fitsTheScreen(page);
    }
  }

  // On a phone, a tapped enquiry opens as a sheet over the list, inside the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/enquiries');
  await page.getByRole('button', { name: 'Siddharth Raghunathan-Iyer, show details' }).click();
  const sheet = page.getByRole('complementary', { name: 'Siddharth Raghunathan-Iyer' });
  await expect(sheet).toBeInViewport();
  const box = (await sheet.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // The Payments tab's instalments are cards with their labels.
  await page.goto(`/projects/${projectId}/payments`);
  const first = page.getByRole('table', { name: 'Instalments' }).locator('tbody tr').first();
  await expect(first.locator('td[data-label="Due"]')).toContainText('10 Jan 2027');
});
