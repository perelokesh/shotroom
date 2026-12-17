import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * The CRM path: a studio logs an enquiry, confirms the deal, adds an event with two photographers
 * from its team, and sees them on the project page.
 */
test('an enquiry becomes a project with an event and its two photographers', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('E2E Photographer');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.test`);
  // A throwaway account on the local test server, made for this run only.
  await page.getByLabel('Password').fill(`e2e-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Studio name').fill('E2E Studio');
  await page.getByRole('button', { name: 'Create studio' }).click();

  // The team, so the event has someone to choose.
  const nav = page.getByRole('navigation', { name: 'Studio' });
  await nav.getByRole('link', { name: 'Team' }).click();
  await expect(nav.getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
  for (const name of ['Arjun Nair', 'Dev Sharma', 'Meera Joshi']) {
    await page.getByLabel('Full name').fill(name);
    await page.getByRole('button', { name: 'Save person' }).click();
    await expect(page.getByRole('rowheader', { name })).toBeVisible();
  }

  // Log the enquiry.
  await nav.getByRole('link', { name: 'Enquiries' }).click();
  await page.getByRole('button', { name: 'Log enquiry' }).click();
  await page.getByLabel('Name').fill('Ananya Mehta');
  await page.getByLabel('Email').fill('ananya.mehta@example.test');
  await page.getByLabel('Event', { exact: true }).fill('Wedding, 3 days');
  await page.getByLabel('Date').fill('2027-02-14');
  await page.getByLabel('Place').fill('Jaipur, Rajasthan');
  await page.getByRole('button', { name: 'Save enquiry' }).click();

  const details = page.getByRole('complementary', { name: 'Ananya Mehta' });
  await expect(details).toContainText('Wedding, 3 days');
  await expect(page.getByRole('rowheader', { name: 'Ananya Mehta' })).toBeVisible();

  // Escape closes the panel, and the row opens it again.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.getByRole('button', { name: 'Ananya Mehta, show details' }).click();
  await expect(details).toBeVisible();

  // Confirm the deal: a client and a project, and the project opens.
  await details.getByRole('button', { name: 'Confirm deal' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Ananya Mehta, Wedding, 3 days' }),
  ).toBeVisible();
  const projectUrl = page.url();

  // Add an event with two of the three photographers.
  await page.getByRole('link', { name: 'Add event' }).click();
  await page.getByLabel('Event name').fill('Sangeet');
  await page.getByLabel('Date').fill('2027-02-14');
  await page.getByLabel('Start time').fill('19:00');
  await page.getByLabel('Days').fill('2');
  await page.getByLabel('Place').fill('Jaipur');
  const arjun = page.getByRole('button', { name: 'Arjun Nair' });
  const dev = page.getByRole('button', { name: 'Dev Sharma' });
  await arjun.click();
  await dev.click();
  await expect(arjun).toHaveAttribute('aria-pressed', 'true');
  await expect(dev).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Meera Joshi' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.getByRole('button', { name: 'Save event' }).click();

  // Back on the project page, the event lists both photographers and not the third.
  await expect(page).toHaveURL(projectUrl);
  const row = page.getByRole('row', { name: /Sangeet/ });
  await expect(row).toContainText('19:00');
  await expect(row).toContainText('Jaipur');
  const crew = row.getByRole('list', { name: 'Photographers for Sangeet' });
  await expect(crew.getByRole('listitem')).toHaveText(['Arjun Nair', 'Dev Sharma']);
  await expect(row).not.toContainText('Meera Joshi');

  // The same after a reload: it came from the server, not from the page's memory.
  await page.reload();
  await expect(
    page.getByRole('list', { name: 'Photographers for Sangeet' }).getByRole('listitem'),
  ).toHaveText(['Arjun Nair', 'Dev Sharma']);
});
