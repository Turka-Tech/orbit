import { internal, validationFailed } from '@orbit/shared';
import { transactionalEmailConfigured } from '@orbit/shared/utils';
import { Resend } from 'resend';
import { z } from 'zod';

export const emailMessageSchema = z.object({
  to: z.string().email().max(254),
  subject: z.string().trim().min(1).max(255),
  html: z.string().min(1),
  text: z.string().min(1),
  attachments: z
    .array(
      z.object({
        filename: z.string(),
        contentId: z.string(),
        contentType: z.literal('image/png'),
        content: z.string().min(1),
      }),
    )
    .optional(),
  idempotencyKey: z.string().trim().min(1).max(191),
});

export type EmailMessage = z.infer<typeof emailMessageSchema>;

export interface EmailSendResult {
  readonly providerId: string | null;
}

export interface EmailTransport {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export const DEFAULT_FROM = 'Orbit <auth@orbit.local>';

export function assertEmailConfigured(environment: NodeJS.ProcessEnv = process.env): void {
  if (!transactionalEmailConfigured(environment)) {
    throw validationFailed(
      'Email delivery is unavailable. In local development, set MAILPIT_API_URL to the Mailpit HTTP API. For deployed email, configure RESEND_API_KEY and EMAIL_FROM with a verified sender domain.',
    );
  }
}

export class ResendTransport implements EmailTransport {
  private readonly client: Resend;
  private readonly from: string;

  constructor(apiKey: string, from: string = DEFAULT_FROM) {
    if (apiKey.trim().length === 0) throw validationFailed('RESEND_API_KEY is required.');
    this.client = new Resend(apiKey);
    this.from = from;
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const response = await this.client.emails.send(
      {
        from: this.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.attachments ? { attachments: message.attachments } : {}),
      },
      { idempotencyKey: message.idempotencyKey },
    );
    if (response.error !== null) {
      throw internal(response.error.message, response.error);
    }
    return { providerId: response.data?.id ?? null };
  }
}

const mailpitUrlSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username.length === 0 &&
    url.password.length === 0
  );
});

const mailpitAddressSchema = z.object({
  Email: z.email(),
  Name: z.string().optional(),
});

const mailpitResponseSchema = z.object({ ID: z.string().optional() });

class MailpitTransport implements EmailTransport {
  private readonly endpoint: URL;
  private readonly from: z.infer<typeof mailpitAddressSchema>;

  constructor(apiUrl: string, from: string) {
    const parsedUrl = mailpitUrlSchema.safeParse(apiUrl);
    if (!parsedUrl.success) {
      throw validationFailed('MAILPIT_API_URL must be an HTTP or HTTPS URL without credentials.', {
        cause: parsedUrl.error,
      });
    }
    this.endpoint = new URL('/api/v1/send', parsedUrl.data);
    this.from = parseMailpitAddress(from);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        From: this.from,
        To: [{ Email: message.to }],
        Subject: message.subject,
        HTML: message.html,
        Text: message.text,
        ...(message.attachments
          ? {
              Attachments: message.attachments.map((attachment) => ({
                Content: attachment.content,
                Filename: attachment.filename,
                ContentType: attachment.contentType,
                ContentID: attachment.contentId,
              })),
            }
          : {}),
      }),
    });
    if (!response.ok) throw internal(`Mailpit rejected the email with HTTP ${response.status}.`);
    let body: unknown;
    try {
      body = JSON.parse(await response.text()) as unknown;
    } catch (error: unknown) {
      throw internal('Mailpit returned an invalid send response.', error);
    }
    const parsed = mailpitResponseSchema.safeParse(body);
    if (!parsed.success) throw internal('Mailpit returned an invalid send response.', parsed.error);
    return { providerId: parsed.data.ID ?? null };
  }
}

function parseMailpitAddress(value: string): z.infer<typeof mailpitAddressSchema> {
  const match = /^(.+?)\s*<([^<>]+)>$/.exec(value.trim());
  const address = match?.[2];
  if (address === undefined) return mailpitAddressSchema.parse({ Email: value.trim() });
  const name = match?.[1]?.trim();
  return mailpitAddressSchema.parse({
    Email: address.trim(),
    ...(name ? { Name: name } : {}),
  });
}

export const emailEnvSchema = z.object({
  RESEND_API_KEY: z.string().trim().min(1).max(255),
  EMAIL_FROM: z.string().trim().min(1).max(320).default(DEFAULT_FROM),
});

export function createEmailTransport(env: NodeJS.ProcessEnv = process.env): EmailTransport {
  const mailpitApiUrl = blankToUndefined(env['MAILPIT_API_URL']);
  const from = blankToUndefined(env['EMAIL_FROM']) ?? DEFAULT_FROM;
  if (env['NODE_ENV'] === 'development' && mailpitApiUrl !== undefined) {
    return new MailpitTransport(mailpitApiUrl, from);
  }
  const parsed = emailEnvSchema.safeParse({
    RESEND_API_KEY: blankToUndefined(env['RESEND_API_KEY']),
    EMAIL_FROM: from,
  });
  if (!parsed.success) {
    throw validationFailed('RESEND_API_KEY is required to send email.', {
      cause: parsed.error,
    });
  }
  return new ResendTransport(parsed.data.RESEND_API_KEY, parsed.data.EMAIL_FROM);
}

function blankToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim().length === 0 ? undefined : value;
}
