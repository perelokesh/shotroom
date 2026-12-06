import nodemailer from 'nodemailer';

/** One email: a subject and a short plain-text body with a link in it. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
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
    async send(mail) {
      await transport.sendMail({ from, ...mail });
    },
  };
}

/** The two account emails. Plain text: they are read on phones, often in a hurry. */
export const accountMails = {
  resetPassword(to: string, url: string): Mail {
    return {
      to,
      subject: 'Choose a new Shotroom password',
      text: [
        'Someone asked to change the password of your Shotroom account.',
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
      subject: 'Confirm your email for Shotroom',
      text: [
        'Confirm that this is your email, so you can get your password back if you forget it:',
        '',
        url,
      ].join('\n'),
    };
  },
};
