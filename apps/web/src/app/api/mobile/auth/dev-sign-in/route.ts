import { issueMobileCredentialsForSession } from '@orbit/core';
import { db, eq, schema } from '@orbit/db';
import { mobileDevSignInSchema } from '@orbit/shared/validators';
import { z } from 'zod';
import { DEV_LOGIN_HEADER, devLoginEnabled } from '@/lib/api/dev-login.ts';
import { listDevUsers } from '@/lib/api/dev-users.ts';
import {
  handleMobileAuthRoute,
  mobileAuthFailure,
  mobileAuthHeaders,
  mobileAuthJson,
  mobileCredentialPayload,
  mobileRequestBody,
} from '@/lib/api/mobile-auth.ts';
import { auth } from '@/lib/auth/server.ts';

const signInResponseSchema = z.object({
  token: z.string().min(1),
  user: z.object({ id: z.string().min(1) }),
});

export async function POST(request: Request): Promise<Response> {
  if (!devLoginEnabled()) return mobileAuthJson({ error: 'not_found' }, 404);
  return await handleMobileAuthRoute(async () => {
    const input = mobileDevSignInSchema.parse(await mobileRequestBody(request));
    const allowedUsers = await listDevUsers();
    if (!allowedUsers.some((user) => user.email.toLowerCase() === input.email)) {
      return mobileAuthFailure(401, 'This development account is not available.');
    }
    const forwarded = mobileAuthHeaders(request);
    forwarded.set(DEV_LOGIN_HEADER, '1');
    let signedIn: Response;
    try {
      const otp = await auth.api.createVerificationOTP({
        body: { email: input.email, type: 'sign-in' },
      });
      signedIn = await auth.api.signInEmailOTP({
        body: { email: input.email, otp },
        headers: forwarded,
        asResponse: true,
      });
    } catch {
      return mobileAuthFailure(401, 'Could not sign in with this development account.');
    }
    if (!signedIn.ok) {
      return mobileAuthFailure(401, 'Could not sign in with this development account.');
    }
    let raw: unknown;
    try {
      raw = await signedIn.json();
    } catch {
      return mobileAuthFailure(500, 'Could not complete sign-in. Try again.');
    }
    const result = signInResponseSchema.safeParse(raw);
    if (!result.success) return mobileAuthFailure(500, 'Could not complete sign-in. Try again.');
    const [sourceSession] = await db
      .select({ id: schema.session.id })
      .from(schema.session)
      .where(eq(schema.session.token, result.data.token))
      .limit(1);
    if (sourceSession === undefined) {
      return mobileAuthFailure(500, 'Could not complete sign-in. Try again.');
    }
    const credentials = await issueMobileCredentialsForSession(
      result.data.user.id,
      sourceSession.id,
    );
    return mobileCredentialPayload(credentials);
  });
}
