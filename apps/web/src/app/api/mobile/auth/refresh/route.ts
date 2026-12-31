import { rotateMobileRefreshToken } from '@orbit/core';
import { mobileRefreshSchema } from '@orbit/shared/validators';
import {
  handleMobileAuthRoute,
  mobileAuthFailure,
  mobileCredentialPayload,
  mobileRequestBody,
} from '@/lib/api/mobile-auth.ts';

export async function POST(request: Request): Promise<Response> {
  return await handleMobileAuthRoute(async () => {
    const input = mobileRefreshSchema.parse(await mobileRequestBody(request));
    const result = await rotateMobileRefreshToken(input.refresh_token, input.client_id);
    if (result.kind === 'replay') {
      return mobileAuthFailure(401, 'This refresh credential was already used. Sign in again.');
    }
    if (result.kind === 'invalid') {
      return mobileAuthFailure(
        401,
        'This refresh credential is invalid or expired. Sign in again.',
      );
    }
    return mobileCredentialPayload(result.credentials);
  });
}
