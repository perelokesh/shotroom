import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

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

  await page.locator('input[type=file]').first().setInputFiles(SAMPLE);
  // The worker makes the thumbnail; the tile then shows a picture.
  await expect(page.locator('.lib-tile img')).toHaveCount(1, { timeout: 60_000 });

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Select e2e-sample.jpg' }).click();
  await page.getByRole('button', { name: 'Share' }).click();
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

  await page.getByRole('link', { name: 'Clients' }).click();
  await expect(page.getByRole('cell', { name: 'Priya' })).toBeVisible();
  await page.getByRole('link', { name: 'Links' }).click();
  await page.getByRole('button', { name: 'Who liked and downloaded' }).first().click();
  await expect(page.getByText('Liked e2e-sample.jpg')).toBeVisible();
  await expect(page.getByText('1 download', { exact: false }).first()).toBeVisible();
});
