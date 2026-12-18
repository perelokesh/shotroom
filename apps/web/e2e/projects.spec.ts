import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { makeProject, signUpWithStudio, upload } from './helpers';

const SAMPLE = fileURLToPath(new URL('./fixtures/e2e-sample.jpg', import.meta.url));

/**
 * Every photo belongs to a project: a photo uploaded to project A shows on A only, and a link made
 * from A shows A's photos and nothing else.
 */
test('a photo uploaded to a project shows on that project only, and its link shows only its photos', async ({
  page,
  browser,
}) => {
  const folder = await mkdtemp(join(tmpdir(), 'shotroom-e2e-'));
  const wedding = join(folder, 'wedding-a.jpg');
  const newborn = join(folder, 'newborn-b.jpg');
  await copyFile(SAMPLE, wedding);
  await copyFile(SAMPLE, newborn);

  try {
    await signUpWithStudio(page);
    const projectA = await makeProject(page, 'Priya & Arjun, Wedding');
    const projectB = await makeProject(page, 'Meera, Newborn');

    // Upload to A from its Photos tab: the dialog starts on A, and the batch line names it.
    await page.goto(`/projects/${projectA}`);
    await page
      .getByRole('navigation', { name: 'Project' })
      .getByRole('link', { name: 'Photos' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectA}/photos$`));
    await upload(page, wedding, 'Priya & Arjun, Wedding');
    await expect(page.getByText('to Priya & Arjun, Wedding')).toBeVisible();
    await expect(page.locator('.lib-tile img')).toHaveCount(1, { timeout: 60_000 });

    // Upload to B from B's Photos tab. Its dialog names B and lists no other project.
    await page.goto(`/projects/${projectB}/photos`);
    await expect(page.getByRole('heading', { level: 1, name: 'Meera, Newborn' })).toBeVisible();
    await upload(page, newborn, 'Meera, Newborn');
    await expect(page.locator('.lib-tile img')).toHaveCount(1, { timeout: 60_000 });

    // There is no studio-wide photo page: every client's photos stay inside their project.
    await page.goto('/photos');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();

    // A's Photos tab shows A's photo only; B's shows B's only.
    const names = async () => {
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      const labels = await page
        .getByRole('button', { name: /^Select .+\.jpg$/ })
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
      await page.getByRole('button', { name: 'Done' }).click();
      return labels;
    };
    await page.goto(`/projects/${projectB}/photos`);
    await expect(page.locator('.lib-tile img')).toHaveCount(1);
    expect(await names()).toEqual(['Select newborn-b.jpg']);
    await page.goto(`/projects/${projectA}/photos`);
    await expect(page.locator('.lib-tile img')).toHaveCount(1);
    expect(await names()).toEqual(['Select wedding-a.jpg']);

    // A link made from A holds A's photo and nothing else.
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('button', { name: 'Select wedding-a.jpg' }).click();
    await expect(page.getByText('1 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByRole('dialog').getByText('From Priya & Arjun, Wedding')).toBeVisible();
    await page.getByLabel('Gallery name').fill('Priya & Arjun, wedding');
    await page.getByRole('button', { name: 'Make link' }).click();
    const galleryUrl = await page.getByLabel('Gallery address').inputValue();
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();

    const client = await (await browser.newContext()).newPage();
    await client.goto(galleryUrl);
    await expect(client.getByRole('heading', { name: 'Priya & Arjun, wedding' })).toBeVisible();
    await expect(client.locator('.gallery-tile')).toHaveCount(1);
    const token = galleryUrl.split('/s/')[1]!;
    const gallery = (await (await client.request.get(`/api/public/shares/${token}`)).json()) as {
      photos: { filename: string }[];
    };
    expect(gallery.photos.map((photo) => photo.filename)).toEqual(['wedding-a.jpg']);
    await client.context().close();

    // The project's Gallery tab lists the link, and the Links page names its project.
    await page.goto(`/projects/${projectA}/gallery`);
    await expect(page.locator('.link-row', { hasText: 'Priya & Arjun, wedding' })).toBeVisible();
    await page.goto('/links');
    await expect(page.locator('.link-row', { hasText: 'Priya & Arjun, wedding' })).toContainText(
      'Priya & Arjun, Wedding',
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
