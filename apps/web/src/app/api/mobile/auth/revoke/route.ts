import { revokeMobileCredential } from '@orbit/core';
import { mobileRevokeSchema } from '@orbit/shared/validators';
import { handleMobileAuthRoute, mobileRequestBody } from '@/lib/api/mobile-auth.ts';

export async function POST(request: Request): Promise<Response> {
  return await handleMobileAuthRoute(async () => {
    const input = mobileRevokeSchema.parse(await mobileRequestBody(request));
    await revokeMobileCredential(input.token);
    return { revoked: true };
  });
}
