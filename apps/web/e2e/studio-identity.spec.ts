import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { makeProject, upload } from './helpers';

const SAMPLE = fileURLToPath(new URL('./fixtures/e2e-sample.jpg', import.meta.url));

/**
 * Each studio's pages show the studio, not the platform: the admin header and tab carry its name,
 * the footer names the product, and a client reaches the same gallery by the studio's own host
 * ({slug}.localhost) or by the path fallback (/g/{slug}).
 */
test("a studio's pages show the studio, by its host and by its path", async ({ page, browser }) => {
  const slug = `e2e-${randomBytes(4).toString('hex')}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('E2E Photographer');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.test`);
  // A throwaway account on the local test server, made for this run only.
  await page.getByLabel('Password').fill(`e2e-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();

  // A reserved address is refused before it is sent.
  await page.getByLabel('Studio name').fill('Rao E2E Studio');
  await page.getByLabel('Address (optional)').fill('admin');
  await expect(page.getByText('The address "admin" is reserved. Choose another.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create studio' })).toBeDisabled();
  await page.getByLabel('Address (optional)').fill(slug);
  await page.getByRole('button', { name: 'Create studio' }).click();
  // A new studio lands on Home.
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

  // The header and the tab show the studio; the product is only in the footer.
  const sidebar = page.getByRole('complementary');
  await expect(sidebar.locator('.sidenav-brand .studio-name')).toHaveText('Rao E2E Studio');
  await expect(page).toHaveTitle('Rao E2E Studio');
  await expect(sidebar.getByText('Powered by Shootroom')).toBeVisible();

  // Settings: a light accent is refused with its ratio; a dark one is kept.
  await page
    .getByRole('navigation', { name: 'Studio' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await page.getByLabel('Tagline').fill('Weddings across Karnataka');
  await page.getByLabel('Accent colour', { exact: true }).fill('#F5C518');
  await expect(page.getByText(/contrast of 1\.63:1/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  // The API refuses it too, with the ratio, for a client that skips the screen.
  const refused = await page.request.patch('/api/studio/profile', {
    data: { accentColor: '#F5C518' },
  });
  expect(refused.status()).toBe(400);
  expect(((await refused.json()) as { ratio: number }).ratio).toBe(1.63);
  await page.getByLabel('Accent colour', { exact: true }).fill('#1F4E79');
  await page.getByLabel('Studio name').fill('Rao Studio E2E');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  await expect(sidebar.locator('.sidenav-brand .studio-name')).toHaveText('Rao Studio E2E');
  await expect(page).toHaveTitle('Rao Studio E2E');

  // A gallery to open.
  const projectId = await makeProject(page, 'E2E wedding');
  await page.goto(`/projects/${projectId}/photos`);
  await upload(page, SAMPLE, 'E2E wedding');
  await expect(page.locator('.lib-tile img')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Select e2e-sample.jpg' }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByLabel('Gallery name').fill('E2E wedding');
  await page.getByRole('button', { name: 'Make link' }).click();
  const token = (await page.getByLabel('Gallery address').inputValue()).split('/s/')[1]!;

  const client = await (await browser.newContext()).newPage();
  const seen: string[] = [];
  for (const url of [
    `http://${slug}.localhost:5173/s/${token}`,
    `http://localhost:5173/g/${slug}/s/${token}`,
  ]) {
    await client.goto(url);
    await expect(client.getByRole('heading', { name: 'E2E wedding' })).toBeVisible();
    const head = client.locator('.gallery-head');
    await expect(head.getByText('Rao Studio E2E')).toBeVisible();
    await expect(head.getByText('Weddings across Karnataka')).toBeVisible();
    await expect(client.getByText('Powered by Shootroom')).toBeVisible();
    await expect(client).toHaveTitle('E2E wedding · Rao Studio E2E');
    // The accent colours buttons, not text. A like brings up the name card with its Save button
    // (each address is its own site to the browser, so each asks once).
    await client.locator('.gallery-tile').first().hover();
    await client
      .getByRole('button', { name: /like this photo/i })
      .first()
      .click();
    const save = client.locator('.name-card').getByRole('button', { name: 'Save' });
    seen.push(await save.evaluate((button) => getComputedStyle(button).backgroundColor));
    expect(await head.locator('h1').evaluate((h1) => getComputedStyle(h1).color)).not.toBe(
      'rgb(31, 78, 121)',
    );
  }
  // The same gallery, the same studio colour, by host and by path.
  expect(seen).toEqual(['rgb(31, 78, 121)', 'rgb(31, 78, 121)']);

  // Under another studio's address the link does not exist.
  await client.goto(`http://localhost:5173/g/not-${slug}/s/${token}`);
  await expect(client.getByRole('heading', { name: 'Gallery not found' })).toBeVisible();
  await client.context().close();
});
