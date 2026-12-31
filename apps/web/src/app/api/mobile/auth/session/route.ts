import { handleMobileAuthRoute, mobileBearerContext } from '@/lib/api/mobile-auth.ts';

export async function GET(request: Request): Promise<Response> {
  return await handleMobileAuthRoute(async () => {
    const mobile = await mobileBearerContext(request);
    return {
      user: {
        id: mobile.userId,
        name: mobile.userName,
        email: mobile.userEmail,
        image: mobile.userImage,
      },
      session: {
        expires_at: mobile.sessionExpiresAt.toISOString(),
        scopes: mobile.scopes,
      },
    };
  });
}
