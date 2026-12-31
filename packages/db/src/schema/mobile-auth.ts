import { index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { session, user } from './auth.ts';

export const mobileAuthTransaction = pgTable(
  'mobile_auth_transaction',
  {
    tokenHash: text('token_hash').primaryKey(),
    email: text('email').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('mobile_auth_transaction_email_idx').on(table.email)],
);

export const mobileAuthGrant = pgTable(
  'mobile_auth_grant',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull(),
    audience: text('audience').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    scopes: text('scopes').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('mobile_auth_grant_user_idx').on(table.userId),
    index('mobile_auth_grant_session_idx').on(table.sessionId),
    index('mobile_auth_grant_active_idx').on(table.id, table.expiresAt),
  ],
);

export const mobileAuthAccessToken = pgTable(
  'mobile_auth_access_token',
  {
    id: text('id').primaryKey(),
    grantId: text('grant_id')
      .notNull()
      .references(() => mobileAuthGrant.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('mobile_auth_access_token_hash_unique').on(table.tokenHash),
    index('mobile_auth_access_token_grant_idx').on(table.grantId),
    index('mobile_auth_access_token_expiry_idx').on(table.expiresAt),
  ],
);

export const mobileAuthRefreshToken = pgTable(
  'mobile_auth_refresh_token',
  {
    id: text('id').primaryKey(),
    grantId: text('grant_id')
      .notNull()
      .references(() => mobileAuthGrant.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('mobile_auth_refresh_token_hash_unique').on(table.tokenHash),
    index('mobile_auth_refresh_token_grant_idx').on(table.grantId),
    index('mobile_auth_refresh_token_expiry_idx').on(table.expiresAt),
  ],
);
