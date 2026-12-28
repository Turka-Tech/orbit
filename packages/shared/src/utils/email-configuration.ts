import { z } from 'zod';

export function emailConfigured(
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  if (!environment['RESEND_API_KEY']?.trim()) return false;
  const sender = environment['EMAIL_FROM']?.trim() ?? '';
  const address = (/<([^<>]+)>$/.exec(sender)?.[1] ?? sender).trim();
  const parsed = z.email().safeParse(address);
  if (!parsed.success) return false;
  const domain = parsed.data.slice(parsed.data.lastIndexOf('@') + 1).toLowerCase();
  return domain !== 'localhost' && !domain.endsWith('.local');
}

export function mailpitConfigured(
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  if (environment['NODE_ENV'] !== 'development') return false;
  const value = environment['MAILPIT_API_URL']?.trim();
  if (!value) return false;
  const parsed = z.url().safeParse(value);
  if (!parsed.success) return false;
  const url = new URL(parsed.data);
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username.length === 0 &&
    url.password.length === 0
  );
}

export function transactionalEmailConfigured(
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  return emailConfigured(environment) || mailpitConfigured(environment);
}
