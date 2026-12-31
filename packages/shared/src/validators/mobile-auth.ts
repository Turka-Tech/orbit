import { z } from 'zod';
import { idSchema } from './common.ts';

export const MOBILE_AUTH_CLIENT_ID = 'orbit-mobile';
export const MOBILE_AUTH_AUDIENCE = 'urn:orbit:mobile-api';
export const MOBILE_AUTH_READ_SCOPE = 'orbit.mobile.read';
export const MOBILE_AUTH_WRITE_SCOPE = 'orbit.mobile.write';
export const MOBILE_AUTH_SCOPES = [MOBILE_AUTH_READ_SCOPE, MOBILE_AUTH_WRITE_SCOPE] as const;
export const MOBILE_AUTH_ACCESS_TTL_SECONDS = 600;
export const MOBILE_AUTH_REFRESH_TTL_SECONDS = 2_592_000;
export const MOBILE_AUTH_OTP_TTL_SECONDS = 300;

const emailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());
const challengeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const verifierSchema = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const transactionIdSchema = z.string().regex(/^omt_[A-Za-z0-9_-]{43}$/);
const accessTokenSchema = z.string().regex(/^oma_[A-Za-z0-9_-]{43}$/);
const refreshTokenSchema = z.string().regex(/^omr_[A-Za-z0-9_-]{43}$/);

export const mobileOtpRequestSchema = z
  .object({
    email: emailSchema,
    code_challenge: challengeSchema,
    code_challenge_method: z.literal('S256'),
  })
  .strict();

export const mobileOtpVerifySchema = z
  .object({
    transaction_id: transactionIdSchema,
    otp: z.string().regex(/^\d{6}$/),
    code_verifier: verifierSchema,
  })
  .strict();

export const mobileClientSchema = z.literal(MOBILE_AUTH_CLIENT_ID);

export const mobileRefreshSchema = z
  .object({
    client_id: mobileClientSchema,
    refresh_token: refreshTokenSchema,
  })
  .strict();

export const mobileRevokeSchema = z
  .object({
    client_id: mobileClientSchema,
    token: z.union([accessTokenSchema, refreshTokenSchema]),
    token_type_hint: z.enum(['access_token', 'refresh_token']).optional(),
  })
  .strict();

export const mobileDevSignInSchema = z.object({ email: emailSchema }).strict();

export const mobileIssueStatusUpdateSchema = z.object({ stateId: idSchema }).strict();

export const mobileTokenResponseSchema = z
  .object({
    token_type: z.literal('Bearer'),
    access_token: accessTokenSchema,
    expires_in: z.number().int().min(1).max(MOBILE_AUTH_ACCESS_TTL_SECONDS),
    refresh_token: refreshTokenSchema,
    scope: z.literal(MOBILE_AUTH_SCOPES.join(' ')),
  })
  .strict();
