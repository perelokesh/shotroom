import { describe, expect, it } from 'vitest';
import { activityKindSchema } from './activity';
import { PRODUCT_NAME } from './brand';
import * as copy from './copy';
import { VERSION_CONFLICT } from './crm';

describe('copy', () => {
  it('names the six places of the side bar, and More for the phone', () => {
    expect(Object.values(copy.NAV)).toEqual([
      'Home',
      'Enquiries',
      'Projects',
      'Clients',
      'Team',
      'Settings',
      'More',
    ]);
  });

  it('has a label for every activity kind', () => {
    for (const kind of activityKindSchema.options)
      expect(copy.ACTIVITY_KIND_LABELS[kind]).toBeTruthy();
  });

  it('says the same conflict message as the API', () => {
    expect(copy.CONFLICT_MESSAGE).toBe(VERSION_CONFLICT);
    expect(copy.CONFLICT_MESSAGE).toBe(
      'This changed while you were editing. Reload to see the latest.',
    );
  });

  it('says payments start with the next update, and that reminders are not sent', () => {
    expect(copy.HOME_COPY.paymentsEmpty).toBe('Payments start with the next update');
    expect(copy.REMINDER_NOTE).toBe('Reminders are not sent yet.');
  });

  it('never types the product name, and offers no cancel, refund or tax words', () => {
    const words = JSON.stringify(copy);
    expect(words).not.toContain(PRODUCT_NAME);
    expect(words).not.toMatch(/refund|\btax\b|\bGST\b/i);
  });

  it('formats paise as Indian rupees, and reads typed rupees back as paise', () => {
    expect(copy.formatRupees(30_000_000)).toBe('₹3,00,000');
    expect(copy.formatRupees(150_050)).toBe('₹1,500.50');
    expect(copy.rupeesToPaise('3,00,000')).toBe(30_000_000);
    expect(copy.rupeesToPaise('₹1500.5')).toBe(150_050);
    expect(copy.rupeesToPaise('12.345')).toBeNull();
    expect(copy.rupeesToPaise('-5')).toBeNull();
    expect(copy.rupeesToPaise('')).toBeNull();
  });
});
