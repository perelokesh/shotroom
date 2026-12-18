import { fileURLToPath } from 'node:url';
import { expect, test, type Request } from '@playwright/test';
import { pickFiles, signUpWithStudio } from './helpers';

const SAMPLE = fileURLToPath(new URL('./fixtures/e2e-sample.jpg', import.meta.url));

/** "2027-02-14": a day counted from today in India, the day Home asks for. */
const day = (offset: number) => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

/**
 * Home replaces the upload screen at /: one request fills it, a new studio sees every section
 * empty with a hint, and tomorrow's event shows with its team. Uploading moved to the project and
 * event pages.
 */
test('Home shows what needs the studio, in one request, and uploads moved to the photo pages', async ({
  page,
}) => {
  await signUpWithStudio(page);

  // Home loads with one data request: /api/home, besides who is signed in and the health check.
  const asked: string[] = [];
  const onRequest = (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/')) asked.push(path);
  };
  page.on('request', onRequest);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(page.getByText('Nothing booked for tomorrow.')).toBeVisible();
  page.off('request', onRequest);
  expect(asked.filter((path) => path === '/api/home')).toHaveLength(1);
  expect(
    asked.filter((path) => !['/api/home', '/api/me', '/api/health/ready'].includes(path)),
  ).toEqual([]);

  // A new studio: each section says 0, links to its full list, and gives a hint.
  const section = (name: string) => page.getByRole('region', { name: new RegExp(`^${name}`) });
  await expect(section('Tomorrow').getByRole('heading')).toHaveText('Tomorrow 0');
  await expect(section('Coming up')).toContainText('Nothing else booked in the next two weeks.');
  await expect(section('Waiting for you')).toContainText('Nothing waiting.');
  await expect(
    section('Recent activity').getByRole('link', { name: 'All activity' }),
  ).toBeVisible();
  await expect(section('Payments due')).toHaveText(
    'Payments duePayments start with the next update',
  );
  // A new studio sees the setup checklist.
  await expect(section('Get started').getByRole('heading')).toHaveText('Get started 0 of 5');
  // The upload screen is gone from Home.
  await expect(page.getByText('Add photos')).toHaveCount(0);

  // A deal with an event tomorrow and two photographers.
  const person = async (name: string) =>
    (
      (await (
        await page.request.post('/api/team', { data: { name, professions: ['PHOTOGRAPHER'] } })
      ).json()) as {
        photographer: { id: string };
      }
    ).photographer.id;
  const arjun = await person('Arjun Nair');
  const dev = await person('Dev Sharma');
  const enquiry = (await (
    await page.request.post('/api/enquiries', { data: { name: 'Ananya Mehta' } })
  ).json()) as { enquiry: { id: string } };
  const converted = await page.request.post(`/api/enquiries/${enquiry.enquiry.id}/convert`, {
    data: {
      project: { name: 'Mehta wedding' },
      firstEvent: { name: 'Sangeet', dateFrom: day(1), startTime: '19:00' },
      team: [{ photographerId: arjun, role: 'LEAD' }, { photographerId: dev }],
    },
  });
  expect(converted.status()).toBe(201);
  const projectId = ((await converted.json()) as { project: { id: string } }).project.id;

  await page.reload();
  const tomorrow = section('Tomorrow');
  await expect(tomorrow.getByRole('heading')).toHaveText('Tomorrow 1');
  await expect(
    tomorrow.getByRole('list', { name: 'Photographers for Sangeet' }).getByRole('listitem'),
  ).toHaveText(['Arjun Nair, Lead', 'Dev Sharma']);
  await expect(section('Recent activity')).toContainText('confirmed the deal with Ananya Mehta');

  // The event opens its own page, whose "Add photos" files the photo under it.
  await tomorrow.getByRole('link', { name: 'Sangeet' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/events/[0-9a-f-]+$`));
  const eventUrl = page.url();
  const eventId = eventUrl.split('/').at(-1)!;
  await expect(page.getByRole('heading', { level: 1, name: 'Sangeet' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Photographers for Sangeet' }).getByRole('listitem'),
  ).toHaveText(['Arjun Nair, Lead', 'Dev Sharma']);
  await pickFiles(page, SAMPLE);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Into Sangeet, in Mehta wedding.');
  await dialog.getByRole('button', { name: 'Upload 1 photo' }).click();
  await expect(page.locator('.lib-tile')).toHaveCount(1, { timeout: 60_000 });
  // Filed under the event once it has arrived (the tile shows before then).
  await expect
    .poll(async () => {
      const filed = await page.request.get(`/api/images?eventId=${eventId}`);
      return ((await filed.json()) as { counts: { all: number } }).counts.all;
    })
    .toBe(1);

  // The project's own "Add photos", on its Overview, uploads into the project and no event.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Mehta wedding' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Mehta wedding' })).toBeVisible();
  await page.locator('label.add-photos input[type=file]').setInputFiles(SAMPLE);
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/photos$`));
  // Inside the project the dialog names it and lists no other project.
  await expect(dialog.locator('.upload-into')).toContainText('Into Mehta wedding');
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Upload 1 photo' }).click();
  await expect(page.locator('.lib-tile')).toHaveCount(2, { timeout: 60_000 });

  // The event's page still shows only the photo filed under it.
  await page.goto(eventUrl);
  await expect(page.getByRole('heading', { name: 'Photos of Sangeet' })).toBeVisible();
  await expect(page.locator('.lib-tile')).toHaveCount(1);

  // Photos are only inside projects: no All photos in the side bar, and no page for it.
  const nav = page.getByRole('navigation', { name: 'Studio' });
  await expect(nav.getByRole('link', { name: 'All photos' })).toHaveCount(0);
  await page.goto('/photos');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await nav.getByRole('link', { name: 'Home' }).click();
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
});
