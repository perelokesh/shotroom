import { expect, test } from '@playwright/test';
import { signUpWithStudio } from './helpers';

/**
 * The CRM path: a studio logs an enquiry with its source, dates, quote and call-back day, then
 * confirms the deal with a total, a delivery day, a three-instalment plan, the first event and two
 * photographers. The project hub shows it all. A second event that double-books one of them is
 * warned about, saved only on "Add anyway", and marked as a clash on the hub and the Team pages.
 */
test('an enquiry becomes a project with two photographers and three instalments', async ({
  page,
}) => {
  await signUpWithStudio(page);

  // The team, so the deal has someone to book.
  const nav = page.getByRole('navigation', { name: 'Studio' });
  await nav.getByRole('link', { name: 'Team' }).click();
  await expect(nav.getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Add person' }).click();
  const addPerson = page.getByRole('form', { name: 'Add a person' });
  for (const name of ['Arjun Nair', 'Dev Sharma', 'Meera Joshi']) {
    // Everyone does at least one thing.
    await page.getByLabel('Full name').fill(name);
    const photographer = page.getByRole('button', { name: 'Photographer', exact: true });
    await photographer.click();
    await expect(photographer).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Save person' }).click();
    await expect(page.getByRole('rowheader', { name })).toBeVisible();
  }
  // The form stays open for the next person; Cancel closes it.
  await addPerson.getByRole('button', { name: 'Cancel' }).click();
  await expect(addPerson).toBeHidden();

  // Log the enquiry, with the fields from the review.
  await nav.getByRole('link', { name: 'Enquiries' }).click();
  await page.getByRole('button', { name: 'Log enquiry' }).click();
  await page.getByLabel('Name').fill('Ananya Mehta');
  await page.getByLabel('Email').fill('ananya.mehta@example.test');
  await page.getByLabel('Phone').fill('+91 98200 14471');
  await page.getByLabel('Came from').selectOption({ label: 'Instagram' });
  await page.getByLabel('Event', { exact: true }).fill('Wedding');
  await page.getByLabel('Dates they asked about').fill('14 and 15 Feb 2027');
  await page.getByLabel('First day').fill('2027-02-14');
  await page.getByLabel('Place', { exact: true }).fill('Jaipur, Rajasthan');
  await page.getByLabel('Quote (₹)').fill('300000');
  await page.getByLabel('Call back on').fill('2027-01-05');
  await page.getByRole('button', { name: 'Save enquiry' }).click();

  const details = page.getByRole('complementary', { name: 'Ananya Mehta' });
  await expect(details).toContainText('Instagram');
  await expect(details).toContainText('14 and 15 Feb 2027');
  const row = page.getByRole('row', { name: /Ananya Mehta/ });
  await expect(row).toContainText('₹3,00,000');
  await expect(row).toContainText('5 Jan 2027');

  // Talking, through the status panel.
  await details.getByLabel('Status').selectOption({ label: 'Talking' });
  await expect(details).toContainText('Talking');

  // Escape closes the panel, and the row opens it again.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.getByRole('button', { name: 'Ananya Mehta, show details' }).click();
  await expect(details).toBeVisible();

  // Details can be corrected, with the version read.
  await details.getByRole('button', { name: 'Edit details' }).click();
  const editing = page.getByRole('form', { name: 'Edit Ananya Mehta' });
  await expect(editing.getByLabel('Name', { exact: true })).toHaveValue('Ananya Mehta');
  await editing.getByLabel('Place', { exact: true }).fill('Jaipur, Rajasthan');
  await editing.getByRole('button', { name: 'Save enquiry' }).click();
  await expect(details).toBeVisible();

  // Confirm the deal, on a page of its own: the form starts from the enquiry.
  await details.getByRole('button', { name: 'Confirm deal' }).click();
  await expect(page).toHaveURL(/\/enquiries\/[0-9a-f-]+\/confirm$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Confirm deal' })).toBeVisible();
  const deal = page.getByRole('form', { name: 'Ananya Mehta' });
  await expect(deal.getByLabel('Name', { exact: true })).toHaveValue('Ananya Mehta');
  await expect(deal.getByLabel('Phone')).toHaveValue('+919820014471');
  await expect(deal.getByLabel('Project name')).toHaveValue('Ananya Mehta, Wedding');
  await expect(deal.getByLabel('Total (₹)')).toHaveValue('300000');
  await expect(deal.getByLabel('First day')).toHaveValue('2027-02-14');
  await expect(deal.getByLabel('Venue')).toHaveValue('Jaipur, Rajasthan');
  await deal.getByLabel('Photos due').fill('2027-03-15');
  await deal.getByLabel('Event name').fill('Sangeet');
  await deal.getByLabel('Last day').fill('2027-02-15');
  await deal.getByLabel('Start time').fill('19:00');

  // Two of the three photographers: the first leads, the second shoots second.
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
  await expect(deal.getByLabel("Arjun Nair's role")).toHaveValue('LEAD');
  await expect(deal.getByLabel("Dev Sharma's role")).toHaveValue('SECOND_SHOOTER');

  // Three instalments: a plan that does not add up is refused before anything is sent.
  await deal.getByRole('button', { name: 'Plan three instalments' }).click();
  for (const [index, due] of ['2027-01-10', '2027-02-01', '2027-03-15'].entries()) {
    await deal.getByLabel(`Instalment ${index + 1} due`).fill(due);
    await deal.getByLabel(`Instalment ${index + 1} amount (₹)`).fill('50000');
  }
  await expect(deal.locator('#plan-sum')).toHaveText(
    'Adds up to ₹1,50,000: ₹1,50,000 short of the total',
  );
  await deal.getByRole('button', { name: 'Split evenly' }).click();
  await expect(deal.getByLabel('Instalment 3 amount (₹)')).toHaveValue('100000');
  await expect(deal.locator('#plan-sum')).toHaveText('Adds up to ₹3,00,000');

  // Sent once, with an Idempotency-Key.
  const sent = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && /\/api\/enquiries\/.+\/convert$/.test(request.url()),
  );
  await deal.getByRole('button', { name: 'Confirm deal' }).click();
  expect((await sent).headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);

  // The project hub: its header line, the team per event and what comes next.
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Ananya Mehta, Wedding' }),
  ).toBeVisible();
  const projectUrl = page.url();
  await expect(page.locator('.project-line')).toHaveText(
    'Wedding 14 Feb 2027 · Jaipur, Rajasthan · Confirmed · Paid ₹0 of ₹3,00,000',
  );
  await expect(page.getByRole('button', { name: 'Share gallery' })).toBeVisible();
  await expect(page.locator('label.add-photos')).toHaveText('Upload');
  await expect(page.getByRole('navigation', { name: 'Project' }).getByRole('link')).toHaveText([
    'Overview',
    'Events',
    'Photos',
    'Gallery',
    'Payments',
    'Activity',
  ]);
  await expect(page.locator('.crm-next')).toHaveText('Next: Sangeet, 14 – 15 Feb 2027');
  await expect(
    page.getByRole('list', { name: 'Team for Sangeet' }).getByRole('listitem'),
  ).toHaveText(['Arjun Nair, Lead', 'Dev Sharma, Second shooter']);
  await expect(page.getByRole('list', { name: 'Team for Sangeet' })).not.toContainText(
    'Meera Joshi',
  );
  await expect(page.getByText('+919820014471')).toBeVisible();
  await expect(page.getByText('Photos due 15 Mar 2027')).toBeVisible();
  // No cancel, refund or tax controls anywhere on the hub.
  await expect(page.getByRole('button', { name: /cancel project|refund|tax/i })).toHaveCount(0);

  // Payments: the three instalments.
  const tabs = page.getByRole('navigation', { name: 'Project' });
  await tabs.getByRole('link', { name: 'Payments' }).click();
  const instalments = page.getByRole('table', { name: 'Instalments' }).locator('tbody tr');
  await expect(instalments).toHaveCount(3);
  await expect(instalments.nth(0)).toContainText('10 Jan 2027');
  await expect(instalments.nth(2)).toContainText('₹1,00,000');

  // Events: a second event on the 15th with Arjun, who is already on the Sangeet that day.
  await tabs.getByRole('link', { name: 'Events' }).click();
  const sangeet = page.getByRole('row', { name: /Sangeet/ });
  await expect(sangeet).toContainText('19:00');
  await expect(sangeet).toContainText('14 – 15 Feb 2027');
  await expect(sangeet).toContainText('Jaipur, Rajasthan');
  await page.getByRole('link', { name: 'Add event' }).click();
  await page.getByLabel('Event name').fill('Reception');
  await page.getByLabel('First day').fill('2027-02-15');
  await expect(page.getByLabel('Reminder')).toBeVisible();
  await expect(page.getByText(/Reminders are not sent yet/)).toBeVisible();
  await page.getByRole('button', { name: 'Arjun Nair', exact: true }).click();
  await page.getByRole('button', { name: 'Save event' }).click();
  const warning = page.getByRole('alertdialog', { name: 'Already booked those days' });
  await expect(warning).toContainText('Arjun Nair is on Sangeet (Ananya Mehta, Wedding)');
  await expect(warning).toBeFocused();

  // Cancel keeps the form as it was, and saves nothing.
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(warning).toBeHidden();
  await expect(page.getByLabel('Event name')).toHaveValue('Reception');

  // Asked again, "Add anyway" books him.
  await page.getByRole('button', { name: 'Save event' }).click();
  await warning.getByRole('button', { name: 'Add anyway' }).click();
  await expect(page).toHaveURL(`${projectUrl}/events`);
  await expect(page.getByRole('row', { name: /Reception/ })).toContainText('Arjun Nair');

  // The Overview marks the clash on both events, after a reload too.
  await page.goto(projectUrl);
  await expect(page.getByRole('list', { name: 'Team for Reception' })).toContainText(
    'Also on Sangeet (Ananya Mehta, Wedding)',
  );
  await expect(page.getByRole('list', { name: 'Team for Sangeet' })).toContainText(
    'Also on Reception (Ananya Mehta, Wedding)',
  );

  // The Gallery tab has no second Share gallery: the header's is the one.
  await page
    .getByRole('navigation', { name: 'Project' })
    .getByRole('link', { name: 'Gallery' })
    .click();
  await expect(page.getByRole('button', { name: 'Share gallery' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'All galleries' })).toBeVisible();

  // On the Team page, a row opens Arjun's page, with his clashes and Deactivate.
  await nav.getByRole('link', { name: 'Team' }).click();
  await page.getByRole('button', { name: 'Open Arjun Nair' }).click();
  await expect(page).toHaveURL(/\/team\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Arjun Nair' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deactivate' })).toBeVisible();

  // His details can be corrected, in the same form as Add a person.
  await page.getByRole('button', { name: 'Edit details' }).click();
  const editPerson = page.getByRole('form', { name: 'Edit Arjun Nair' });
  await expect(editPerson.getByLabel('Full name')).toHaveValue('Arjun Nair');
  await editPerson.getByLabel('Phone (WhatsApp)').fill('+91 98200 55555');
  await editPerson.getByRole('button', { name: 'Save changes' }).click();
  await expect(editPerson).toBeHidden();
  await expect(page.locator('.crm-facts')).toContainText('+919820055555');
  await expect(page.getByRole('region', { name: 'Clashes' })).toContainText(
    'Sangeet (Ananya Mehta, Wedding) and Reception (Ananya Mehta, Wedding)',
  );

  // The client's page lists the project and starts another one. Booked clients show first.
  await nav.getByRole('link', { name: 'Clients' }).click();
  await expect(page.getByRole('button', { name: /^Booked/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Ananya Mehta, open' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ananya Mehta' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ananya Mehta, Wedding' })).toBeVisible();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill('Ananya Mehta, Anniversary');
  await page.getByRole('button', { name: 'Make project' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Ananya Mehta, Anniversary' }),
  ).toBeVisible();
});

/** A stale save keeps what was typed and says so. */
test('a change made elsewhere first is refused, and the form keeps its input', async ({ page }) => {
  await signUpWithStudio(page);
  const made = await page.request.post('/api/enquiries', { data: { name: 'Rohan Iyer' } });
  const { enquiry } = (await made.json()) as { enquiry: { id: string; version: number } };

  await page.goto('/enquiries');
  await page.getByRole('button', { name: 'Rohan Iyer, show details' }).click();
  const details = page.getByRole('complementary', { name: 'Rohan Iyer' });
  // Someone else changes it while it is open.
  const elsewhere = await page.request.patch(`/api/enquiries/${enquiry.id}`, {
    data: { version: enquiry.version, location: 'Pune' },
  });
  expect(elsewhere.status()).toBe(200);

  await details.getByLabel('Quote (₹)').fill('180000');
  await details.getByRole('button', { name: 'Save quote and call back' }).click();
  await expect(details.getByRole('alert')).toHaveText(
    'This changed while you were editing. Reload to see the latest.',
  );
  await expect(details.getByLabel('Quote (₹)')).toHaveValue('180000');
});

/** A booking without an enquiry: New project on Projects, for a new client. */
test('New project on Projects makes a project for a new client', async ({ page }) => {
  await signUpWithStudio(page);
  await page.goto('/projects');
  // Photos live inside each project: no studio-wide photo list here.
  await expect(page.getByRole('link', { name: 'All photos' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New project' }).click();
  const form = page.getByRole('form', { name: 'New project' });
  // No clients yet: the form starts on New client.
  await expect(form.getByLabel('Client', { exact: true })).toHaveValue('new');
  await form.getByLabel('Client name').fill('Kavya Menon');
  await form.getByLabel('Project name').fill('Kavya Menon, Engagement');
  await form.getByLabel('Total (₹)').fill('85000');
  // A total needs a plan that adds up to it.
  await form.getByLabel('Instalment 1 due').fill('2027-03-01');
  await form.getByRole('button', { name: 'Split evenly' }).click();
  await expect(form.getByLabel('Instalment 1 amount (₹)')).toHaveValue('85000');
  await form.getByRole('button', { name: 'Make project' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Kavya Menon, Engagement' }),
  ).toBeVisible();
  await expect(page.locator('.project-line')).toContainText('Paid ₹0 of ₹85,000');

  // The project's details can be corrected from the Overview.
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByLabel('Wedding date').fill('2027-04-20');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.locator('.project-line')).toContainText('Wedding 20 Apr 2027');

  // The owner can delete a project with no photos, after saying yes once.
  await page.getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByText(/You can't undo this from the app/)).toBeVisible();
  await page.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole('link', { name: 'Kavya Menon, Engagement' })).toHaveCount(0);
});
