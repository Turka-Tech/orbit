import type { Database, Transaction } from '@orbit/db';
import { db, schema } from '@orbit/db';
import { randomUUIDv7 } from '@orbit/shared/utils';
import { notificationPushSubscriptionSchema } from '@orbit/shared/validators';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

export interface PushVapidConfiguration {
  readonly subject: string;
  readonly publicKey: string;
  readonly privateKey: string;
}

export type PushDatabase = Database | Transaction;

const pushVapidConfigurationSchema = z.object({
  subject: z.string().trim().min(1).max(255),
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  privateKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export function pushVapidConfiguration(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PushVapidConfiguration | null {
  const values = {
    subject: environment['PUSH_VAPID_SUBJECT']?.trim() ?? '',
    publicKey: environment['PUSH_VAPID_PUBLIC_KEY']?.trim() ?? '',
    privateKey: environment['PUSH_VAPID_PRIVATE_KEY']?.trim() ?? '',
  };
  if (Object.values(values).every((value) => value.length === 0)) return null;
  const parsed = pushVapidConfigurationSchema.safeParse(values);
  return parsed.success ? parsed.data : null;
}

export async function registerPushSubscription(
  userId: string,
  input: unknown,
  database: PushDatabase = db,
): Promise<void> {
  const subscription = notificationPushSubscriptionSchema.parse(input);
  const now = new Date();
  await database
    .insert(schema.notificationPushSubscription)
    .values({
      id: randomUUIDv7(now),
      userId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      expirationTime: subscription.expirationTime,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.notificationPushSubscription.endpoint,
      set: {
        userId,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        expirationTime: subscription.expirationTime,
        updatedAt: now,
      },
    });
}

export async function removePushSubscription(
  userId: string,
  endpoint: string,
  database: PushDatabase = db,
): Promise<void> {
  await database
    .delete(schema.notificationPushSubscription)
    .where(
      and(
        eq(schema.notificationPushSubscription.userId, userId),
        eq(schema.notificationPushSubscription.endpoint, endpoint),
      ),
    );
}

export async function removeAllPushSubscriptions(
  userId: string,
  database: PushDatabase = db,
): Promise<void> {
  await database
    .delete(schema.notificationPushSubscription)
    .where(eq(schema.notificationPushSubscription.userId, userId));
}

export async function pushSubscriptionsForUsers(
  userIds: readonly string[],
  database: PushDatabase = db,
) {
  if (userIds.length === 0) return [];
  return await database
    .select()
    .from(schema.notificationPushSubscription)
    .where(inArray(schema.notificationPushSubscription.userId, [...new Set(userIds)]));
}

export async function removeExpiredPushSubscription(
  subscriptionId: string,
  userId: string,
  database: PushDatabase = db,
): Promise<void> {
  await database
    .delete(schema.notificationPushSubscription)
    .where(
      and(
        eq(schema.notificationPushSubscription.id, subscriptionId),
        eq(schema.notificationPushSubscription.userId, userId),
      ),
    );
}
