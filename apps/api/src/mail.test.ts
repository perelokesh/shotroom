import { PRODUCT_NAME } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import { accountMails, addressOf, fromStudio, studioMails } from './mail';

describe('mail sent for a studio', () => {
  it('comes from "{studio} via the product", and replies go to the studio', () => {
    expect(fromStudio({ displayName: 'Rao Studio', contactEmail: 'hello@rao.studio' })).toEqual({
      fromName: `Rao Studio via ${PRODUCT_NAME}`,
      replyTo: 'hello@rao.studio',
    });
    const mail = studioMails.galleryReady(
      { displayName: 'Rao Studio', contactEmail: 'hello@rao.studio' },
      'priya@example.test',
      'Priya & Arjun',
      'https://rao-studio.shootroom.app/s/x',
    );
    expect(mail.fromName).toBe('Rao Studio via Shootroom');
    expect(mail.replyTo).toBe('hello@rao.studio');
    expect(mail.text).not.toContain(PRODUCT_NAME);
  });

  it('has no reply-to without a contact email, and no header-breaking characters in the name', () => {
    expect(fromStudio({ displayName: 'A "quoted" <studio>', contactEmail: null })).toEqual({
      fromName: `A quoted studio via ${PRODUCT_NAME}`,
    });
  });
});

describe('account mail', () => {
  it('names the product from the one constant', () => {
    const reset = accountMails.resetPassword('a@example.test', 'http://x/reset');
    expect(reset.subject).toBe(`Choose a new ${PRODUCT_NAME} password`);
    expect(reset.text).toContain(`${PRODUCT_NAME} account`);
  });

  it('reads the address out of MAIL_FROM, with or without a name', () => {
    expect(addressOf('Old Name <no-reply@shotroom.test>')).toBe('no-reply@shotroom.test');
    expect(addressOf('no-reply@shotroom.test')).toBe('no-reply@shotroom.test');
  });
});
