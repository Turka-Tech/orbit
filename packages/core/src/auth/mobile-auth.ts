import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, db, eq, isNull, lt, schema, type Transaction } from '@orbit/db';
import { unauthorized } from '@orbit/shared/errors';
import {
  MOBILE_AUTH_ACCESS_TTL_SECONDS,
  MOBILE_AUTH_AUDIENCE,
  MOBILE_AUTH_CLIENT_ID,
  MOBILE_AUTH_OTP_TTL_SECONDS,
  MOBILE_AUTH_REFRESH_TTL_SECONDS,
  MOBILE_AUTH_SCOPES,
} from '@orbit/shared/validators';
import { newId } from '../internal.ts';

const TOKEN_INVALID_MESSAGE = 'This mobile credential is invalid or has expired.';
const TRANSACTION_INVALID_MESSAGE = 'This sign-in request is invalid or has expired.';
const MILLISECONDS_PER_SECOND = 1_000;

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

function codeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

function matchesChallenge(expected: string, verifier: string): boolean {
  const expectedBytes = Buffer.from(expected, 'base64url');
  const actualBytes = Buffer.from(codeChallenge(verifier), 'base64url');
  return expectedBytes.length === actualBytes.length && timingSafeEqual(expectedBytes, actualBytes);
}

function transactionHandle(): string {
  return `omt_${randomBytes(32).toString('base64url')}`;
}

function accessToken(): string {
  return `oma_${randomBytes(32).toString('base64url')}`;
}

function refreshToken(): string {
  return `omr_${randomBytes(32).toString('base64url')}`;
}

export interface MobileAuthTransaction {
  readonly transactionId: string;
  readonly expiresAt: Date;
}

export async function createMobileAuthTransaction(
  email: string,
  challenge: string,
  now: Date = new Date(),
): Promise<MobileAuthTransaction> {
  const transactionId = transactionHandle();
  const expiresAt = new Date(now.getTime() + MOBILE_AUTH_OTP_TTL_SECONDS * MILLISECONDS_PER_SECOND);
  await db.transaction(async (tx) => {
    await tx
      .update(schema.mobileAuthTransaction)
      .set({ consumedAt: now })
      .where(
        and(
          eq(schema.mobileAuthTransaction.email, email),
          isNull(schema.mobileAuthTransaction.consumedAt),
        ),
      );
    await tx
      .delete(schema.mobileAuthTransaction)
      .where(lt(schema.mobileAuthTransaction.expiresAt, now));
    await tx.insert(schema.mobileAuthTransaction).values({
      tokenHash: tokenHash(transactionId),
      email,
      codeChallenge: challenge,
      expiresAt,
      consumedAt: null,
      createdAt: now,
    });
  });
  return { transactionId, expiresAt };
}

export async function getMobileAuthTransactionEmail(
  transactionId: string,
  verifier: string,
  now: Date = new Date(),
): Promise<string> {
  const [record] = await db
    .select()
    .from(schema.mobileAuthTransaction)
    .where(eq(schema.mobileAuthTransaction.tokenHash, tokenHash(transactionId)))
    .limit(1);
  if (
    record === undefined ||
    record.consumedAt !== null ||
    record.expiresAt <= now ||
    !matchesChallenge(record.codeChallenge, verifier)
  ) {
    throw unauthorized(TRANSACTION_INVALID_MESSAGE);
  }
  return record.email;
}

export interface MobileCredentialSet {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: Date;
  readonly refreshToken: string;
  readonly scope: string;
}

function createCredentialSet(grantExpiresAt: Date, now: Date): MobileCredentialSet {
  const access = accessToken();
  const refresh = refreshToken();
  const accessTokenExpiresAt = new Date(
    Math.min(
      now.getTime() + MOBILE_AUTH_ACCESS_TTL_SECONDS * MILLISECONDS_PER_SECOND,
      grantExpiresAt.getTime(),
    ),
  );
  return {
    accessToken: access,
    accessTokenExpiresAt,
    refreshToken: refresh,
    scope: MOBILE_AUTH_SCOPES.join(' '),
  };
}

async function storeCredentialSet(
  executor: Transaction,
  grantId: string,
  grantExpiresAt: Date,
  now: Date,
): Promise<MobileCredentialSet> {
  const credentials = createCredentialSet(grantExpiresAt, now);
  await executor.insert(schema.mobileAuthAccessToken).values({
    id: newId(),
    grantId,
    tokenHash: tokenHash(credentials.accessToken),
    createdAt: now,
    expiresAt: credentials.accessTokenExpiresAt,
  });
  await executor.insert(schema.mobileAuthRefreshToken).values({
    id: newId(),
    grantId,
    tokenHash: tokenHash(credentials.refreshToken),
    createdAt: now,
    expiresAt: grantExpiresAt,
    rotatedAt: null,
  });
  return credentials;
}

async function createGrantCredentials(
  executor: Transaction,
  userId: string,
  sessionId: string,
  now: Date,
): Promise<MobileCredentialSet> {
  const [source] = await executor
    .select({ userId: schema.session.userId, sessionExpiresAt: schema.session.expiresAt })
    .from(schema.session)
    .where(eq(schema.session.id, sessionId))
    .limit(1)
    .for('share');
  if (source === undefined || source.userId !== userId || source.sessionExpiresAt <= now) {
    throw unauthorized(TOKEN_INVALID_MESSAGE);
  }
  const grantExpiresAt = new Date(
    Math.min(
      source.sessionExpiresAt.getTime(),
      now.getTime() + MOBILE_AUTH_REFRESH_TTL_SECONDS * MILLISECONDS_PER_SECOND,
    ),
  );
  const grantId = newId();
  await executor.insert(schema.mobileAuthGrant).values({
    id: grantId,
    clientId: MOBILE_AUTH_CLIENT_ID,
    audience: MOBILE_AUTH_AUDIENCE,
    userId,
    sessionId,
    scopes: [...MOBILE_AUTH_SCOPES],
    createdAt: now,
    expiresAt: grantExpiresAt,
    revokedAt: null,
  });
  return storeCredentialSet(executor, grantId, grantExpiresAt, now);
}

export function issueMobileCredentialsForSession(
  userId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<MobileCredentialSet> {
  return db.transaction((tx) => createGrantCredentials(tx, userId, sessionId, now));
}

export function completeMobileAuthTransaction(
  transactionId: string,
  verifier: string,
  userId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<MobileCredentialSet> {
  return db.transaction(async (tx) => {
    const [record] = await tx
      .select()
      .from(schema.mobileAuthTransaction)
      .where(eq(schema.mobileAuthTransaction.tokenHash, tokenHash(transactionId)))
      .limit(1)
      .for('update');
    if (
      record === undefined ||
      record.consumedAt !== null ||
      record.expiresAt <= now ||
      !matchesChallenge(record.codeChallenge, verifier)
    ) {
      throw unauthorized(TRANSACTION_INVALID_MESSAGE);
    }
    const [identity] = await tx
      .select({ email: schema.user.email })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);
    if (identity === undefined || identity.email.toLowerCase() !== record.email) {
      throw unauthorized(TRANSACTION_INVALID_MESSAGE);
    }
    const [consumed] = await tx
      .update(schema.mobileAuthTransaction)
      .set({ consumedAt: now })
      .where(
        and(
          eq(schema.mobileAuthTransaction.tokenHash, tokenHash(transactionId)),
          isNull(schema.mobileAuthTransaction.consumedAt),
        ),
      )
      .returning({ tokenHash: schema.mobileAuthTransaction.tokenHash });
    if (consumed === undefined) throw unauthorized(TRANSACTION_INVALID_MESSAGE);
    return createGrantCredentials(tx, userId, sessionId, now);
  });
}

export interface MobileAccessContext {
  readonly grantId: string;
  readonly userId: string;
  readonly userName: string;
  readonly userEmail: string;
  readonly userImage: string | null;
  readonly sessionId: string;
  readonly activeOrganizationId: string | null;
  readonly sessionExpiresAt: Date;
  readonly scopes: readonly string[];
}

export async function verifyMobileAccessToken(
  token: string,
  now: Date = new Date(),
): Promise<MobileAccessContext> {
  const [record] = await db
    .select({
      accessExpiresAt: schema.mobileAuthAccessToken.expiresAt,
      grantId: schema.mobileAuthGrant.id,
      clientId: schema.mobileAuthGrant.clientId,
      audience: schema.mobileAuthGrant.audience,
      userId: schema.mobileAuthGrant.userId,
      userName: schema.user.name,
      userEmail: schema.user.email,
      userImage: schema.user.image,
      sessionId: schema.mobileAuthGrant.sessionId,
      activeOrganizationId: schema.session.activeOrganizationId,
      sessionExpiresAt: schema.session.expiresAt,
      grantExpiresAt: schema.mobileAuthGrant.expiresAt,
      grantRevokedAt: schema.mobileAuthGrant.revokedAt,
      scopes: schema.mobileAuthGrant.scopes,
    })
    .from(schema.mobileAuthAccessToken)
    .innerJoin(
      schema.mobileAuthGrant,
      eq(schema.mobileAuthGrant.id, schema.mobileAuthAccessToken.grantId),
    )
    .innerJoin(schema.session, eq(schema.session.id, schema.mobileAuthGrant.sessionId))
    .innerJoin(schema.user, eq(schema.user.id, schema.mobileAuthGrant.userId))
    .where(eq(schema.mobileAuthAccessToken.tokenHash, tokenHash(token)))
    .limit(1);
  if (
    record === undefined ||
    record.clientId !== MOBILE_AUTH_CLIENT_ID ||
    record.audience !== MOBILE_AUTH_AUDIENCE ||
    record.grantRevokedAt !== null ||
    record.accessExpiresAt <= now ||
    record.grantExpiresAt <= now ||
    record.sessionExpiresAt <= now ||
    record.scopes.some((scope) => !(MOBILE_AUTH_SCOPES as readonly string[]).includes(scope)) ||
    !MOBILE_AUTH_SCOPES.every((scope) => record.scopes.includes(scope))
  ) {
    throw unauthorized(TOKEN_INVALID_MESSAGE);
  }
  return {
    grantId: record.grantId,
    userId: record.userId,
    userName: record.userName,
    userEmail: record.userEmail,
    userImage: record.userImage,
    sessionId: record.sessionId,
    activeOrganizationId: record.activeOrganizationId,
    sessionExpiresAt: record.sessionExpiresAt,
    scopes: record.scopes,
  };
}

export type MobileRefreshResult =
  | { readonly kind: 'rotated'; readonly credentials: MobileCredentialSet }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'replay' };

export function rotateMobileRefreshToken(
  presentedToken: string,
  clientId: string,
  now: Date = new Date(),
): Promise<MobileRefreshResult> {
  if (clientId !== MOBILE_AUTH_CLIENT_ID) return Promise.resolve({ kind: 'invalid' });
  return db.transaction(async (tx) => {
    const [refresh] = await tx
      .select()
      .from(schema.mobileAuthRefreshToken)
      .where(eq(schema.mobileAuthRefreshToken.tokenHash, tokenHash(presentedToken)))
      .limit(1)
      .for('update');
    if (refresh === undefined) return { kind: 'invalid' };
    const [grant] = await tx
      .select()
      .from(schema.mobileAuthGrant)
      .where(eq(schema.mobileAuthGrant.id, refresh.grantId))
      .limit(1)
      .for('update');
    if (
      grant === undefined ||
      grant.clientId !== clientId ||
      grant.audience !== MOBILE_AUTH_AUDIENCE ||
      grant.revokedAt !== null
    ) {
      return { kind: 'invalid' };
    }
    if (refresh.rotatedAt !== null) {
      await tx
        .update(schema.mobileAuthGrant)
        .set({ revokedAt: now })
        .where(
          and(eq(schema.mobileAuthGrant.id, grant.id), isNull(schema.mobileAuthGrant.revokedAt)),
        );
      return { kind: 'replay' };
    }
    const [source] = await tx
      .select({ userId: schema.session.userId, expiresAt: schema.session.expiresAt })
      .from(schema.session)
      .where(eq(schema.session.id, grant.sessionId))
      .limit(1)
      .for('share');
    if (
      refresh.expiresAt <= now ||
      grant.expiresAt <= now ||
      source === undefined ||
      source.userId !== grant.userId ||
      source.expiresAt <= now
    ) {
      await tx
        .update(schema.mobileAuthGrant)
        .set({ revokedAt: now })
        .where(
          and(eq(schema.mobileAuthGrant.id, grant.id), isNull(schema.mobileAuthGrant.revokedAt)),
        );
      return { kind: 'invalid' };
    }
    const [rotated] = await tx
      .update(schema.mobileAuthRefreshToken)
      .set({ rotatedAt: now })
      .where(
        and(
          eq(schema.mobileAuthRefreshToken.id, refresh.id),
          isNull(schema.mobileAuthRefreshToken.rotatedAt),
        ),
      )
      .returning({ id: schema.mobileAuthRefreshToken.id });
    if (rotated === undefined) {
      await tx
        .update(schema.mobileAuthGrant)
        .set({ revokedAt: now })
        .where(
          and(eq(schema.mobileAuthGrant.id, grant.id), isNull(schema.mobileAuthGrant.revokedAt)),
        );
      return { kind: 'replay' };
    }
    const credentials = await storeCredentialSet(tx, grant.id, grant.expiresAt, now);
    return { kind: 'rotated', credentials };
  });
}

export async function revokeMobileCredential(token: string, now: Date = new Date()): Promise<void> {
  const hash = tokenHash(token);
  await db.transaction(async (tx) => {
    const [access] = await tx
      .select({ grantId: schema.mobileAuthAccessToken.grantId })
      .from(schema.mobileAuthAccessToken)
      .where(eq(schema.mobileAuthAccessToken.tokenHash, hash))
      .limit(1);
    const [refresh] =
      access === undefined
        ? await tx
            .select({ grantId: schema.mobileAuthRefreshToken.grantId })
            .from(schema.mobileAuthRefreshToken)
            .where(eq(schema.mobileAuthRefreshToken.tokenHash, hash))
            .limit(1)
        : [];
    const grantId = access?.grantId ?? refresh?.grantId;
    if (grantId === undefined) return;
    await tx
      .update(schema.mobileAuthGrant)
      .set({ revokedAt: now })
      .where(and(eq(schema.mobileAuthGrant.id, grantId), isNull(schema.mobileAuthGrant.revokedAt)));
  });
}
