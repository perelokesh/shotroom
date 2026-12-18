import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { makeProject, upload } from './helpers';

const SAMPLE = fileURLToPath(new URL('./fixtures/e2e-sample.jpg', import.meta.url));

/**
 * The main path of the product, as people use it: a photographer signs up, uploads a photo, shares
 * it; a client opens the link, likes the photo, leaves a name and downloads the original, which must
 * be identical to the uploaded file; the studio sees who it was.
 */
test('a studio shares a photo and sees which client liked it', async ({ page, browser }) => {
  const email = `e2e-${randomUUID()}@example.test`;
  // A throwaway account on the local test server, made for this run only.
  const password = `e2e-${randomUUID()}`;

  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('E2E Photographer');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();

  await page.getByLabel('Studio name').fill('E2E Studio');
  await page.getByRole('button', { name: 'Create studio' }).click();
  // A new studio lands on Home.
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

  const projectId = await makeProject(page, 'E2E wedding');
  await page.goto(`/projects/${projectId}/photos`);
  await upload(page, SAMPLE, 'E2E wedding');
  // The worker makes the thumbnail; the tile then shows a picture.
  await expect(page.locator('.lib-tile img')).toHaveCount(1, { timeout: 60_000 });

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Select e2e-sample.jpg' }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByLabel('Gallery name').fill('E2E wedding');
  await page.getByRole('button', { name: 'Make link' }).click();
  const galleryUrl = await page.getByLabel('Gallery address').inputValue();
  expect(galleryUrl).toMatch(/\/s\//);
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Link made')).toBeVisible();

  // The client, in a browser of their own with no login.
  const client = await (await browser.newContext()).newPage();
  await client.goto(galleryUrl!);
  await expect(client.getByRole('heading', { name: 'E2E wedding' })).toBeVisible();
  await client.locator('.gallery-tile').first().hover();
  await client.getByRole('button', { name: 'Like this photo' }).first().click();
  await client.getByLabel('Your name').fill('Priya');
  await client.getByRole('button', { name: 'Save' }).click();
  await expect(client.getByText('Your likes are saved as Priya')).toBeVisible();

  // The original comes back byte for byte.
  await client.locator('.gallery-tile').first().hover();
  await client.getByRole('button', { name: 'Download' }).first().click();
  const saving = client.waitForEvent('download');
  await client.getByRole('menuitem', { name: 'Original file' }).click();
  const downloaded = await saving;
  expect(downloaded.suggestedFilename()).toBe('e2e-sample.jpg');
  const sha256 = async (path: string) =>
    createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  expect(await sha256((await downloaded.path())!)).toBe(await sha256(SAMPLE));

  await page
    .getByRole('navigation', { name: 'Studio' })
    .getByRole('link', { name: 'Clients' })
    .click();
  // Priya only gave her name in the gallery: she is a gallery visitor, not a booked client.
  await page.getByRole('button', { name: /^Gallery visitors/ }).click();
  await expect(page.getByRole('rowheader', { name: 'Priya' })).toBeVisible();
  // Share links left the side bar; the page is still there, and on each project's Gallery tab.
  await page.goto('/links');
  await page.getByRole('button', { name: 'Who liked and downloaded' }).first().click();
  await expect(page.getByText('Liked e2e-sample.jpg')).toBeVisible();
  await expect(page.getByText('1 download', { exact: false }).first()).toBeVisible();
});

const API_DIR = fileURLToPath(new URL('../../api/', import.meta.url));

/** Signs up a new studio and uploads the sample photo into a project, ready to share. */
async function studioWithPhoto(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('E2E Photographer');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.test`);
  // A throwaway account on the local test server, made for this run only.
  await page.getByLabel('Password').fill(`e2e-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Studio name').fill('E2E Studio');
  await page.getByRole('button', { name: 'Create studio' }).click();
  // A new studio lands on Home.
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  const projectId = await makeProject(page, 'E2E project');
  await page.goto(`/projects/${projectId}/photos`);
  await upload(page, SAMPLE, 'E2E project');
  await expect(page.locator('.lib-tile img')).toHaveCount(1, { timeout: 60_000 });
  return projectId;
}

/** Shares the sample photo from its project and returns the gallery's address. */
async function makeLink(page: Page, projectId: string, name: string): Promise<string> {
  await page.goto(`/projects/${projectId}/photos`);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Select e2e-sample.jpg' }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByLabel('Gallery name').fill(name);
  await page.getByRole('button', { name: 'Make link' }).click();
  const url = await page.getByLabel('Gallery address').inputValue();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Link made')).toBeVisible();
  return url;
}

/** The studio's own id for a link, read through its session. */
async function linkId(page: Page, name: string): Promise<string> {
  const response = await page.request.get('/api/shares');
  const { items } = (await response.json()) as { items: { id: string; name: string }[] };
  const link = items.find((item) => item.name === name);
  if (!link) throw new Error(`no link called ${name}`);
  return link.id;
}

/** What a client sees once a link has closed. */
async function expectClosed(browser: Browser, url: string) {
  const client = await (await browser.newContext()).newPage();
  await client.goto(url);
  await expect(client.getByRole('heading', { name: 'This gallery has closed' })).toBeVisible();
  await expect(client.getByText('This link is no longer available.')).toBeVisible();
  await client.context().close();
}

test('a link that has ended, or was turned off, shows the client it is no longer available', async ({
  page,
  browser,
}) => {
  const projectId = await studioWithPhoto(page);

  // Ended: no studio can pick a date in the past, so the test moves the end date by the database clock.
  const endedUrl = await makeLink(page, projectId, 'E2E ended');
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      '--env-file=../../.env',
      'scripts/end-share-link.ts',
      await linkId(page, 'E2E ended'),
    ],
    { cwd: API_DIR, stdio: 'inherit' },
  );
  await expectClosed(browser, endedUrl);
  await page.goto('/links');
  await expect(page.locator('.link-row', { hasText: 'E2E ended' })).toContainText('Ended');

  // Turned off from the Links page.
  const offUrl = await makeLink(page, projectId, 'E2E turned off');
  await page.goto('/links');
  const row = page.locator('.link-row', { hasText: 'E2E turned off' });
  await row.getByRole('button', { name: 'Turn off' }).click();
  await row.getByRole('button', { name: 'Turn off' }).click();
  await expect(row).toContainText('Turned off');
  await expectClosed(browser, offUrl);
});

test('a link changed to web copies only hands out the web copy and nothing else', async ({
  page,
  browser,
}) => {
  const projectId = await studioWithPhoto(page);
  const url = await makeLink(page, projectId, 'E2E web only');

  // The studio narrows the downloads after making the link.
  await page.goto('/links');
  const row = page.locator('.link-row', { hasText: 'E2E web only' });
  await row.getByRole('button', { name: 'Change' }).click();
  await row.getByLabel('Original file').uncheck();
  await row.getByLabel('Full-size JPEG').uncheck();
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText('Web size');
  await expect(row).not.toContainText('Original file');

  const client = await (await browser.newContext()).newPage();
  await client.goto(url);
  await expect(client.getByRole('heading', { name: 'E2E web only' })).toBeVisible();
  await client.locator('.gallery-tile').first().hover();
  // One size left, so the button downloads it straight away, without a menu.
  const saving = client.waitForEvent('download', { timeout: 60_000 });
  await client.getByRole('button', { name: 'Download, web size' }).first().click();
  const skip = client.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  expect((await saving).suggestedFilename()).toBe('e2e-sample-web.jpg');

  // The other sizes are refused by the API, not just hidden.
  const token = url.split('/s/')[1]!;
  const visitor = { 'x-shotroom-visitor': randomUUID() };
  const gallery = (await (
    await client.request.get(`/api/public/shares/${token}`, { headers: visitor })
  ).json()) as { photos: { id: string }[] };
  for (const quality of ['ORIGINAL', 'JPEG_COPY']) {
    const refused = await client.request.get(
      `/api/public/shares/${token}/photos/${gallery.photos[0]!.id}/download?quality=${quality}`,
      { headers: visitor },
    );
    expect(refused.status()).toBe(403);
  }
  await client.context().close();
});
