import { completeMobileAuthTransaction, getMobileAuthTransactionEmail } from '@orbit/core';
import { db, eq, schema } from '@orbit/db';
import { mobileOtpVerifySchema } from '@orbit/shared/validators';
import { z } from 'zod';
import {
  handleMobileAuthRoute,
  mobileAuthFailure,
  mobileAuthHeaders,
  mobileCredentialPayload,
  mobileRequestBody,
} from '@/lib/api/mobile-auth.ts';
import { auth } from '@/lib/auth/server.ts';

const signInResponseSchema = z.object({
  token: z.string().min(1),
  user: z.object({ id: z.string().min(1) }),
});

export async function POST(request: Request): Promise<Response> {
  return await handleMobileAuthRoute(async () => {
    const input = mobileOtpVerifySchema.parse(await mobileRequestBody(request));
    const email = await getMobileAuthTransactionEmail(input.transaction_id, input.code_verifier);
    let signedIn: Response;
    try {
      signedIn = await auth.api.signInEmailOTP({
        body: { email, otp: input.otp },
        headers: mobileAuthHeaders(request),
        asResponse: true,
      });
    } catch {
      return mobileAuthFailure(401, 'The sign-in code is invalid or expired. Request a new code.');
    }
    if (!signedIn.ok) {
      return mobileAuthFailure(
        signedIn.status === 429 ? 429 : 401,
        signedIn.status === 429
          ? 'Too many attempts. Request a new code shortly.'
          : 'The sign-in code is invalid or expired. Request a new code.',
      );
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
    const credentials = await completeMobileAuthTransaction(
      input.transaction_id,
      input.code_verifier,
      result.data.user.id,
      sourceSession.id,
    );
    return mobileCredentialPayload(credentials);
  });
}
