import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * The CRM path: a studio logs an enquiry and confirms the deal with its client, project, first event
 * and two photographers, and sees them on the project page. A second event that double-books one of
 * them is warned about, and saved only when the studio says "Add anyway".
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

  // The team, so the deal has someone to book. Arjun is a photographer.
  const nav = page.getByRole('navigation', { name: 'Studio' });
  await nav.getByRole('link', { name: 'Team' }).click();
  await expect(nav.getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
  for (const name of ['Arjun Nair', 'Dev Sharma', 'Meera Joshi']) {
    await page.getByLabel('Full name').fill(name);
    if (name === 'Arjun Nair') {
      const photographer = page.getByRole('button', { name: 'Photographer', exact: true });
      await photographer.click();
      await expect(photographer).toHaveAttribute('aria-pressed', 'true');
    }
    await page.getByRole('button', { name: 'Save person' }).click();
    await expect(page.getByRole('rowheader', { name })).toBeVisible();
  }
  await expect(page.getByRole('row', { name: /Arjun Nair/ })).toContainText('Photographer');

  // Log the enquiry.
  await nav.getByRole('link', { name: 'Enquiries' }).click();
  await page.getByRole('button', { name: 'Log enquiry' }).click();
  await page.getByLabel('Name').fill('Ananya Mehta');
  await page.getByLabel('Email').fill('ananya.mehta@example.test');
  await page.getByLabel('Phone').fill('+91 98200 14471');
  await page.getByLabel('Event', { exact: true }).fill('Wedding');
  await page.getByLabel('Date').fill('2027-02-14');
  await page.getByLabel('Place').fill('Jaipur, Rajasthan');
  await page.getByRole('button', { name: 'Save enquiry' }).click();

  const details = page.getByRole('complementary', { name: 'Ananya Mehta' });
  await expect(details).toContainText('Wedding');
  await expect(page.getByRole('rowheader', { name: 'Ananya Mehta' })).toBeVisible();

  // Escape closes the panel, and the row opens it again.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.getByRole('button', { name: 'Ananya Mehta, show details' }).click();
  await expect(details).toBeVisible();

  // Confirm the deal: the form starts from the enquiry.
  await details.getByRole('button', { name: 'Confirm deal' }).click();
  const deal = page.getByRole('form', { name: 'Ananya Mehta' });
  await expect(deal.getByLabel('Name', { exact: true })).toHaveValue('Ananya Mehta');
  await expect(deal.getByLabel('Phone')).toHaveValue('+91 98200 14471');
  await expect(deal.getByLabel('Project name')).toHaveValue('Ananya Mehta, Wedding');
  await expect(deal.getByLabel('Date')).toHaveValue('2027-02-14');
  await deal.getByLabel('Event name').fill('Sangeet');
  await deal.getByLabel('Start time').fill('19:00');
  await deal.getByLabel('Days').fill('2');

  // Two of the three photographers; Arjun's role comes from what he does, and is changed.
  const arjun = deal.getByRole('button', { name: 'Arjun Nair', exact: true });
  const dev = deal.getByRole('button', { name: 'Dev Sharma', exact: true });
  await arjun.click();
  await dev.click();
  await expect(arjun).toHaveAttribute('aria-pressed', 'true');
  await expect(dev).toHaveAttribute('aria-pressed', 'true');
  await expect(deal.getByRole('button', { name: 'Meera Joshi', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(deal.getByLabel("Arjun Nair's role")).toHaveValue('Photographer');
  await deal.getByLabel("Arjun Nair's role").fill('Lead photographer');
  await deal.getByRole('button', { name: 'Confirm deal' }).click();

  // The project opens with the client, the event and both photographers, and not the third.
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Ananya Mehta, Wedding' }),
  ).toBeVisible();
  const projectUrl = page.url();
  const row = page.getByRole('row', { name: /Sangeet/ });
  await expect(row).toContainText('19:00');
  await expect(row).toContainText('14 – 15 Feb 2027');
  await expect(row).toContainText('Jaipur, Rajasthan');
  const crew = row.getByRole('list', { name: 'Photographers for Sangeet' });
  await expect(crew.getByRole('listitem')).toHaveText([
    'Arjun Nair, Lead photographer',
    'Dev Sharma',
  ]);
  await expect(row).not.toContainText('Meera Joshi');
  await expect(page.getByText('+91 98200 14471')).toBeVisible();

  // A second event on the 15th with Arjun: he is already on the Sangeet that day.
  await page.getByRole('link', { name: 'Add event' }).click();
  await page.getByLabel('Event name').fill('Reception');
  await page.getByLabel('Date').fill('2027-02-15');
  await page.getByRole('button', { name: 'Arjun Nair', exact: true }).click();
  await page.getByRole('button', { name: 'Save event' }).click();
  const warning = page.getByRole('alertdialog', { name: 'Already booked that day' });
  await expect(warning).toContainText('Arjun Nair is on Sangeet (Ananya Mehta, Wedding)');
  await expect(warning).toBeFocused();

  // Cancel keeps the form as it was, and saves nothing.
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(warning).toBeHidden();
  await expect(page.getByLabel('Event name')).toHaveValue('Reception');

  // Asked again, "Add anyway" books him.
  await page.getByRole('button', { name: 'Save event' }).click();
  await warning.getByRole('button', { name: 'Add anyway' }).click();
  await expect(page).toHaveURL(projectUrl);
  await expect(
    page.getByRole('list', { name: 'Photographers for Reception' }).getByRole('listitem'),
  ).toHaveText(['Arjun Nair, Photographer']);

  // The same after a reload: it came from the server, not from the page's memory.
  await page.reload();
  await expect(
    page.getByRole('list', { name: 'Photographers for Sangeet' }).getByRole('listitem'),
  ).toHaveText(['Arjun Nair, Lead photographer', 'Dev Sharma']);

  // On the Team page, Arjun's events show the clash.
  await nav.getByRole('link', { name: 'Team' }).click();
  await page.getByRole('button', { name: 'Arjun Nair, show events' }).click();
  const person = page.getByRole('complementary', { name: 'Arjun Nair' });
  await expect(person).toContainText('2 coming. 2 share a day with another of their events.');
  await expect(person).toContainText('Clashes with Reception (Ananya Mehta, Wedding)');
  await page.keyboard.press('Escape');
  await expect(person).toBeHidden();
});
