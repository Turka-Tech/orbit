import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { issueMobileCredentialsForSession } from '@orbit/core';
import { createWorkspace, resetDatabase, type Workspace } from '@orbit/core/test-support';
import { db, eq, schema } from '@orbit/db';
import { mobileTokenResponseSchema } from '@orbit/shared/validators';
import { z } from 'zod';
import { GET as getIssues } from '@/app/api/issues/route.ts';
import { POST as mobileDevSignIn } from '@/app/api/mobile/auth/dev-sign-in/route.ts';
import { POST as requestOtp } from '@/app/api/mobile/auth/otp/request/route.ts';
import { POST as verifyOtp } from '@/app/api/mobile/auth/otp/verify/route.ts';
import { GET as getMobileSession } from '@/app/api/mobile/auth/session/route.ts';
import { auth } from '@/lib/auth/server.ts';

const originalDevLogin = process.env['ORBIT_DEV_LOGIN'];
const originalNodeEnvDescriptor = Object.getOwnPropertyDescriptor(process.env, 'NODE_ENV');

let workspace: Workspace;

function createVerifier(): string {
  return randomBytes(32).toString('base64url');
}

function setNodeEnv(value: string): void {
  Object.defineProperty(process.env, 'NODE_ENV', {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

function restoreNodeEnv(): void {
  if (originalNodeEnvDescriptor === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
  else Object.defineProperty(process.env, 'NODE_ENV', originalNodeEnvDescriptor);
}

function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function jsonRequest(url: string, value: unknown, headers?: HeadersInit): Request {
  const requestHeaders = new Headers(headers);
  requestHeaders.set('content-type', 'application/json');
  return new Request(url, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(value),
  });
}

beforeEach(async () => {
  await resetDatabase();
  workspace = await createWorkspace('Nova');
});

describe('mobile authentication routes', () => {
  it('completes OTP sign-in without returning browser cookies and serves a protected API', async () => {
    process.env['ORBIT_DEV_LOGIN'] = '1';
    const codeVerifier = createVerifier();
    const requested = await requestOtp(
      jsonRequest(
        'http://localhost/api/mobile/auth/otp/request',
        {
          email: workspace.adminUser.email,
          code_challenge: challengeFor(codeVerifier),
          code_challenge_method: 'S256',
        },
        { 'x-orbit-dev-login': '1' },
      ),
    );
    expect(requested.status).toBe(200);
    expect(requested.headers.get('cache-control')).toBe('no-store');
    const requestBody = z
      .object({ transaction_id: z.string(), expires_in: z.number() })
      .parse(await requested.json());
    const otp = await auth.api.createVerificationOTP({
      body: { email: workspace.adminUser.email, type: 'sign-in' },
    });
    const wrongVerifierResponse = await verifyOtp(
      jsonRequest('http://localhost/api/mobile/auth/otp/verify', {
        transaction_id: requestBody.transaction_id,
        otp,
        code_verifier: createVerifier(),
      }),
    );
    expect(wrongVerifierResponse.status).toBe(401);

    const wrongOtp = String((Number(otp) + 1) % 1_000_000).padStart(6, '0');
    const wrongOtpResponse = await verifyOtp(
      jsonRequest('http://localhost/api/mobile/auth/otp/verify', {
        transaction_id: requestBody.transaction_id,
        otp: wrongOtp,
        code_verifier: codeVerifier,
      }),
    );
    expect(wrongOtpResponse.status).toBe(401);

    const verified = await verifyOtp(
      jsonRequest('http://localhost/api/mobile/auth/otp/verify', {
        transaction_id: requestBody.transaction_id,
        otp,
        code_verifier: codeVerifier,
      }),
    );
    expect(verified.status).toBe(200);
    expect(verified.headers.get('set-cookie')).toBeNull();
    const credentials = mobileTokenResponseSchema.parse(await verified.json());
    expect(credentials.expires_in).toBeLessThanOrEqual(600);

    const identityResponse = await getMobileSession(
      new Request('http://localhost/api/mobile/auth/session', {
        headers: { authorization: `Bearer ${credentials.access_token}` },
      }),
    );
    expect(identityResponse.status).toBe(200);
    const identity = z
      .object({ user: z.object({ id: z.string(), email: z.string() }) })
      .parse(await identityResponse.json());
    expect(identity.user.id).toBe(workspace.adminUser.id);

    const issueResponse = await getIssues(
      new Request('http://localhost/api/issues', {
        headers: { authorization: `Bearer ${credentials.access_token}` },
      }),
    );
    expect(issueResponse.status).toBe(200);
    const replay = await verifyOtp(
      jsonRequest('http://localhost/api/mobile/auth/otp/verify', {
        transaction_id: requestBody.transaction_id,
        otp,
        code_verifier: codeVerifier,
      }),
    );
    expect(replay.status).toBe(401);
  });

  it('rejects invalid bearer tokens and checks membership on every protected API request', async () => {
    const denied = await getIssues(
      new Request('http://localhost/api/issues', {
        headers: { authorization: 'Bearer oma_invalid' },
      }),
    );
    expect(denied.status).toBe(401);

    const sessionId = randomUUID();
    const now = new Date();
    await db.insert(schema.session).values({
      id: sessionId,
      token: `mobile-test-session-${randomUUID()}`,
      userId: workspace.adminUser.id,
      activeOrganizationId: workspace.organizationId,
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });
    const credentials = await issueMobileCredentialsForSession(
      workspace.adminUser.id,
      sessionId,
      now,
    );
    await db.delete(schema.member).where(eq(schema.member.userId, workspace.adminUser.id));
    const noMembership = await getIssues(
      new Request('http://localhost/api/issues', {
        headers: { authorization: `Bearer ${credentials.accessToken}` },
      }),
    );
    expect(noMembership.status).toBe(401);
  });

  it('returns mobile credentials for a seeded user only when development sign-in is enabled', async () => {
    process.env['ORBIT_DEV_LOGIN'] = '1';
    const signedIn = await mobileDevSignIn(
      jsonRequest('http://localhost/api/mobile/auth/dev-sign-in', {
        email: workspace.adminUser.email,
      }),
    );
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get('set-cookie')).toBeNull();
    mobileTokenResponseSchema.parse(await signedIn.json());

    setNodeEnv('production');
    const disabled = await mobileDevSignIn(
      jsonRequest('http://localhost/api/mobile/auth/dev-sign-in', {
        email: workspace.adminUser.email,
      }),
    );
    expect(disabled.status).toBe(404);
    restoreNodeEnv();
  });
});

afterAll(() => {
  if (originalDevLogin === undefined) delete process.env['ORBIT_DEV_LOGIN'];
  else process.env['ORBIT_DEV_LOGIN'] = originalDevLogin;
  restoreNodeEnv();
});
