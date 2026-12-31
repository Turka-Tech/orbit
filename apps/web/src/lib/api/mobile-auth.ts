import {
  type MobileAccessContext,
  type MobileCredentialSet,
  verifyMobileAccessToken,
} from '@orbit/core';
import { unauthorized } from '@orbit/shared/errors';
import { MOBILE_AUTH_ACCESS_TTL_SECONDS } from '@orbit/shared/validators';
import { DEV_LOGIN_HEADER, devLoginEnabled } from '@/lib/api/dev-login.ts';
import { errorResponse, readJson } from '@/lib/api/handler.ts';

const NO_STORE_HEADERS = {
  'cache-control': 'no-store',
  pragma: 'no-cache',
} as const;

export function mobileAuthJson(payload: unknown, status = 200): Response {
  return Response.json(payload, { status, headers: NO_STORE_HEADERS });
}

export async function handleMobileAuthRoute(run: () => Promise<unknown>): Promise<Response> {
  try {
    const result = await run();
    if (result instanceof Response) {
      const headers = new Headers(result.headers);
      for (const [name, value] of Object.entries(NO_STORE_HEADERS)) headers.set(name, value);
      return new Response(result.body, { status: result.status, headers });
    }
    return mobileAuthJson(result ?? { ok: true });
  } catch (error) {
    const response = errorResponse(error);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(NO_STORE_HEADERS)) headers.set(name, value);
    return new Response(response.body, { status: response.status, headers });
  }
}

export async function mobileRequestBody(request: Request): Promise<unknown> {
  return await readJson(request);
}

export function mobileAuthHeaders(request: Request): Headers {
  const forwarded = new Headers();
  for (const name of ['user-agent', 'x-forwarded-for', 'x-real-ip']) {
    const value = request.headers.get(name);
    if (value !== null) forwarded.set(name, value);
  }
  if (devLoginEnabled() && request.headers.get(DEV_LOGIN_HEADER) === '1') {
    forwarded.set(DEV_LOGIN_HEADER, '1');
  }
  return forwarded;
}

export function mobileCredentialPayload(credentials: MobileCredentialSet): {
  readonly token_type: 'Bearer';
  readonly access_token: string;
  readonly expires_in: number;
  readonly refresh_token: string;
  readonly scope: string;
} {
  return {
    token_type: 'Bearer',
    access_token: credentials.accessToken,
    expires_in: Math.max(
      1,
      Math.min(
        MOBILE_AUTH_ACCESS_TTL_SECONDS,
        Math.floor((credentials.accessTokenExpiresAt.getTime() - Date.now()) / 1_000),
      ),
    ),
    refresh_token: credentials.refreshToken,
    scope: credentials.scope,
  };
}

export async function mobileBearerContext(request: Request): Promise<MobileAccessContext> {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) throw unauthorized();
  return await verifyMobileAccessToken(token);
}

export function mobileAuthFailure(status: number, message: string): Response {
  const safeStatus = status === 429 || status === 401 || status === 500 ? status : 400;
  return mobileAuthJson(
    { error: { code: safeStatus === 429 ? 'rate_limited' : 'mobile_auth_failed', message } },
    safeStatus,
  );
}
