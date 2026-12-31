import { createMobileAuthTransaction } from '@orbit/core';
import { MOBILE_AUTH_OTP_TTL_SECONDS, mobileOtpRequestSchema } from '@orbit/shared/validators';
import {
  handleMobileAuthRoute,
  mobileAuthFailure,
  mobileAuthHeaders,
  mobileRequestBody,
} from '@/lib/api/mobile-auth.ts';
import { auth } from '@/lib/auth/server.ts';

export async function POST(request: Request): Promise<Response> {
  return await handleMobileAuthRoute(async () => {
    const input = mobileOtpRequestSchema.parse(await mobileRequestBody(request));
    let sent: Response;
    try {
      sent = await auth.api.sendVerificationOTP({
        body: { email: input.email, type: 'sign-in' },
        headers: mobileAuthHeaders(request),
        asResponse: true,
      });
    } catch {
      return mobileAuthFailure(
        400,
        'Could not send a sign-in code. Check the email and try again.',
      );
    }
    if (!sent.ok) {
      return mobileAuthFailure(
        sent.status,
        sent.status === 429
          ? 'Too many code requests. Try again shortly.'
          : 'Could not send a sign-in code. Check the email and try again.',
      );
    }
    const transaction = await createMobileAuthTransaction(input.email, input.code_challenge);
    return {
      transaction_id: transaction.transactionId,
      expires_in: MOBILE_AUTH_OTP_TTL_SECONDS,
    };
  });
}
