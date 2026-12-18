// Shared by the end-to-end tests. Not a test file itself (Playwright runs only *.spec.ts).
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

/** Signs up a throwaway account on the local test server and creates its studio. */
export async function signUpWithStudio(page: Page, studio = 'E2E Studio') {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('E2E Photographer');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.test`);
  // A throwaway account on the local test server, made for this run only.
  await page.getByLabel('Password').fill(`e2e-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Studio name').fill(studio);
  await page.getByRole('button', { name: 'Create studio' }).click();
  // A new studio lands on Home.
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
}

/**
 * Makes a project through the studio's session, the way confirming a deal does, and returns its id.
 * Every photo belongs to a project.
 */
export async function makeProject(page: Page, name: string): Promise<string> {
  const enquiry = await page.request.post('/api/enquiries', { data: { name } });
  expect(enquiry.status()).toBe(201);
  const { enquiry: made } = (await enquiry.json()) as { enquiry: { id: string } };
  const converted = await page.request.post(`/api/enquiries/${made.id}/convert`, {
    data: { project: { name } },
  });
  expect(converted.status()).toBe(201);
  return ((await converted.json()) as { project: { id: string } }).project.id;
}

/** Picks files and answers the upload dialog with the project it already shows. */
export async function upload(page: Page, files: string | string[], project: string) {
  await pickFiles(page, files);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: /^Upload/ })).toBeVisible();
  // Photos are added inside a project: the dialog names it and lists no other project. (The
  // project list is only a fallback, kept for a page with no project.)
  if (await dialog.getByLabel('Project').count()) {
    await expect(dialog.getByLabel('Project').locator('option:checked')).toHaveText(project);
  } else {
    await expect(dialog.locator('.upload-into')).toContainText(`Into ${project}`);
    await expect(dialog.getByRole('combobox')).toHaveCount(0);
  }
  await dialog.getByRole('button', { name: /^Upload \d+ photos?$/ }).click();
}

/**
 * Picks files once the library has loaded. While it loads, the header's input shows; an empty
 * library then swaps it for the drop zone's, and files set on the old one would go nowhere. So this
 * waits for a photo or the drop zone, not only for "Loading your photos…" to go: on a project's
 * Photos tab that text is not there yet while the project itself loads.
 */
export async function pickFiles(page: Page, files: string | string[]) {
  await expect(
    page
      .locator('.lib-tile')
      .or(page.getByText(/Choose photos or drop them here/))
      .first(),
  ).toBeVisible();
  await expect(page.getByText('Loading your photos…')).toHaveCount(0);
  await page.locator('input[type=file]').first().setInputFiles(files);
}
