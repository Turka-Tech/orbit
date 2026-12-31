import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { db, eq, schema } from '@orbit/db';
import {
  completeMobileAuthTransaction,
  createMobileAuthTransaction,
  getMobileAuthTransactionEmail,
  issueMobileCredentialsForSession,
  revokeMobileCredential,
  rotateMobileRefreshToken,
  verifyMcpAccessToken,
  verifyMobileAccessToken,
} from '../../src/index.ts';
import { createWorkspace, resetDatabase, type Workspace } from '../../src/test-support.ts';

const originalSecret = process.env['BETTER_AUTH_SECRET'];
const TEST_SECRET = 'mobile-auth-test-secret-0123456789abcdef';

let workspace: Workspace;

function verifier(): string {
  return randomBytes(32).toString('base64url');
}

function challengeFor(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

async function createSession(expiresAt = new Date(Date.now() + 86_400_000)): Promise<string> {
  const id = randomUUID();
  const now = new Date();
  await db.insert(schema.session).values({
    id,
    token: `test-session-${randomUUID()}`,
    userId: workspace.adminUser.id,
    activeOrganizationId: workspace.organizationId,
    expiresAt,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

beforeEach(async () => {
  process.env['BETTER_AUTH_SECRET'] = TEST_SECRET;
  await resetDatabase();
  workspace = await createWorkspace('Nova');
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env['BETTER_AUTH_SECRET'];
  else process.env['BETTER_AUTH_SECRET'] = originalSecret;
});

describe('mobile auth transactions', () => {
  it('binds a one-time sign-in transaction to its S256 verifier and user session', async () => {
    const now = new Date();
    const codeVerifier = verifier();
    const transaction = await createMobileAuthTransaction(
      workspace.adminUser.email,
      challengeFor(codeVerifier),
      now,
    );

    await expect(
      getMobileAuthTransactionEmail(transaction.transactionId, verifier(), now),
    ).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await getMobileAuthTransactionEmail(transaction.transactionId, codeVerifier, now)).toBe(
      workspace.adminUser.email,
    );

    const sessionId = await createSession(new Date(now.getTime() + 86_400_000));
    const credentials = await completeMobileAuthTransaction(
      transaction.transactionId,
      codeVerifier,
      workspace.adminUser.id,
      sessionId,
      now,
    );
    const access = await verifyMobileAccessToken(credentials.accessToken, now);
    expect(access.userId).toBe(workspace.adminUser.id);
    expect(access.scopes).toEqual(['orbit.mobile.read', 'orbit.mobile.write']);
    await expect(
      completeMobileAuthTransaction(
        transaction.transactionId,
        codeVerifier,
        workspace.adminUser.id,
        sessionId,
        now,
      ),
    ).rejects.toMatchObject({ code: 'unauthorized' });

    const [stored] = await db
      .select({ tokenHash: schema.mobileAuthAccessToken.tokenHash })
      .from(schema.mobileAuthAccessToken);
    expect(stored?.tokenHash).not.toBe(credentials.accessToken);
  });

  it('rejects expired transactions and invalidates an older transaction after a resend', async () => {
    const now = new Date();
    const firstVerifier = verifier();
    const first = await createMobileAuthTransaction(
      workspace.adminUser.email,
      challengeFor(firstVerifier),
      now,
    );
    const secondVerifier = verifier();
    const second = await createMobileAuthTransaction(
      workspace.adminUser.email,
      challengeFor(secondVerifier),
      new Date(now.getTime() + 1_000),
    );

    await expect(
      getMobileAuthTransactionEmail(
        first.transactionId,
        firstVerifier,
        new Date(now.getTime() + 2_000),
      ),
    ).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(
      getMobileAuthTransactionEmail(
        second.transactionId,
        secondVerifier,
        new Date(now.getTime() + 301_001),
      ),
    ).rejects.toMatchObject({ code: 'unauthorized' });
  });
});

describe('mobile grant and token lifecycle', () => {
  it('rotates refresh credentials and revokes the grant on replay', async () => {
    const now = new Date();
    const sessionId = await createSession(new Date(now.getTime() + 86_400_000));
    const original = await issueMobileCredentialsForSession(workspace.adminUser.id, sessionId, now);
    const rotated = await rotateMobileRefreshToken(original.refreshToken, 'orbit-mobile', now);
    expect(rotated.kind).toBe('rotated');
    if (rotated.kind !== 'rotated') throw new Error('The refresh token did not rotate.');
    expect(rotated.credentials.refreshToken).not.toBe(original.refreshToken);
    expect((await verifyMobileAccessToken(rotated.credentials.accessToken, now)).userId).toBe(
      workspace.adminUser.id,
    );

    const replay = await rotateMobileRefreshToken(
      original.refreshToken,
      'orbit-mobile',
      new Date(now.getTime() + 1_000),
    );
    expect(replay.kind).toBe('replay');
    await expect(
      verifyMobileAccessToken(rotated.credentials.accessToken, new Date(now.getTime() + 1_001)),
    ).rejects.toMatchObject({ code: 'unauthorized' });
    expect(
      await rotateMobileRefreshToken(
        rotated.credentials.refreshToken,
        'orbit-mobile',
        new Date(now.getTime() + 1_002),
      ),
    ).toEqual({ kind: 'invalid' });
    expect(await rotateMobileRefreshToken(original.refreshToken, 'other-client', now)).toEqual({
      kind: 'invalid',
    });
  });

  it('bounds credentials by the Orbit session and rejects expired access tokens', async () => {
    const now = new Date();
    const sessionExpiresAt = new Date(now.getTime() + 1_000);
    const sessionId = await createSession(sessionExpiresAt);
    const credentials = await issueMobileCredentialsForSession(
      workspace.adminUser.id,
      sessionId,
      now,
    );
    expect(credentials.accessTokenExpiresAt).toEqual(sessionExpiresAt);
    await expect(
      verifyMobileAccessToken(credentials.accessToken, new Date(now.getTime() + 1_001)),
    ).rejects.toMatchObject({ code: 'unauthorized' });
    expect(
      await rotateMobileRefreshToken(
        credentials.refreshToken,
        'orbit-mobile',
        new Date(now.getTime() + 1_001),
      ),
    ).toEqual({ kind: 'invalid' });
  });

  it('revokes the full grant and cascades credentials when the Orbit session is deleted', async () => {
    const now = new Date();
    const sessionId = await createSession(new Date(now.getTime() + 86_400_000));
    const credentials = await issueMobileCredentialsForSession(
      workspace.adminUser.id,
      sessionId,
      now,
    );
    await revokeMobileCredential(credentials.refreshToken, now);
    await expect(verifyMobileAccessToken(credentials.accessToken, now)).rejects.toMatchObject({
      code: 'unauthorized',
    });

    const other = await issueMobileCredentialsForSession(workspace.adminUser.id, sessionId, now);
    await db.delete(schema.session).where(eq(schema.session.id, sessionId));
    await expect(verifyMobileAccessToken(other.accessToken, now)).rejects.toMatchObject({
      code: 'unauthorized',
    });
    expect(await db.select().from(schema.mobileAuthGrant)).toHaveLength(0);
  });

  it('keeps mobile credentials outside the MCP token audience', async () => {
    const now = new Date();
    const sessionId = await createSession(new Date(now.getTime() + 86_400_000));
    const credentials = await issueMobileCredentialsForSession(
      workspace.adminUser.id,
      sessionId,
      now,
    );
    await expect(verifyMcpAccessToken(credentials.accessToken, now)).rejects.toMatchObject({
      code: 'unauthorized',
    });
    await expect(verifyMobileAccessToken('mcp_access_token', now)).rejects.toMatchObject({
      code: 'unauthorized',
    });
  });
});
