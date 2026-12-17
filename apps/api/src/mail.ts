import { PRODUCT_NAME } from '@shotroom/shared';
import nodemailer from 'nodemailer';

/** One email: a subject and a short plain-text body with a link in it. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** The sender's display name. Left out: the product's name. */
  fromName?: string;
  /** Where the reader's reply goes. Left out: back to MAIL_FROM. */
  replyTo?: string;
}

/** The studio fields a mail sent for a studio needs. */
export interface StudioSender {
  displayName: string;
  contactEmail: string | null;
}

/**
 * How mail sent for a studio (to its clients) is addressed: from "{displayName} via Shootroom" at
 * the platform's own address, so it passes the platform's mail checks, and with replies going to
 * the studio. A studio with no contact email gets no reply-to: replies then reach the platform.
 */
export function fromStudio(studio: StudioSender): Pick<Mail, 'fromName' | 'replyTo'> {
  // Quotes and angle brackets would break the header; a name is never worth that.
  const name = studio.displayName.replace(/["<>\r\n]/g, '').trim() || 'A studio';
  return {
    fromName: `${name} via ${PRODUCT_NAME}`,
    ...(studio.contactEmail ? { replyTo: studio.contactEmail } : {}),
  };
}

/** The address part of MAIL_FROM: "no-reply@shootroom.test" for "Shootroom <no-reply@shootroom.test>". */
export function addressOf(from: string): string {
  return /<([^>]+)>/.exec(from)?.[1]?.trim() ?? from.trim();
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/**
 * Sends email over SMTP. In development that is Mailpit (docker compose), which keeps every message
 * and shows it at http://localhost:8025 instead of delivering it.
 */
export function createSmtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport(url);
  return {
    async send({ fromName, replyTo, ...mail }) {
      await transport.sendMail({
        // The name always comes from the code (the product, or "{studio} via {product}"), so a
        // rename is one constant; MAIL_FROM gives the address.
        from: { name: fromName ?? PRODUCT_NAME, address: addressOf(from) },
        ...(replyTo ? { replyTo } : {}),
        ...mail,
      });
    },
  };
}

/** The two account emails. Plain text: they are read on phones, often in a hurry. */
export const accountMails = {
  resetPassword(to: string, url: string): Mail {
    return {
      to,
      subject: `Choose a new ${PRODUCT_NAME} password`,
      text: [
        `Someone asked to change the password of your ${PRODUCT_NAME} account.`,
        '',
        `Choose a new password here (the link works for one hour): ${url}`,
        '',
        'If it was not you, ignore this email. Your password stays the same.',
      ].join('\n'),
    };
  },
  verifyEmail(to: string, url: string): Mail {
    return {
      to,
      subject: `Confirm your email for ${PRODUCT_NAME}`,
      text: [
        'Confirm that this is your email, so you can get your password back if you forget it:',
        '',
        url,
      ].join('\n'),
    };
  },
};

/**
 * Mail a studio sends its clients. None is sent yet (galleries are shared by copying the link); every
 * one added here goes through fromStudio, so clients see the studio, not the platform.
 */
export const studioMails = {
  galleryReady(studio: StudioSender, to: string, galleryName: string, url: string): Mail {
    return {
      to,
      ...fromStudio(studio),
      subject: `${galleryName}: your photos are ready`,
      text: [
        `${studio.displayName} has shared ${galleryName} with you.`,
        '',
        `See your photos here: ${url}`,
        '',
        'Reply to this email to reach the studio.',
      ].join('\n'),
    };
  },
};
