import {
  and,
  asc,
  count,
  type Database,
  db,
  eq,
  lte,
  schema,
  sql,
  type Transaction,
} from '@orbit/db';
import {
  isChannelEnabled,
  issueConversationKey,
  lockNotificationSubjectAccess,
  notifyMany,
  preferenceIndex,
  pushVapidConfiguration,
} from '@orbit/services/notifications';
import { validationFailed } from '@orbit/shared/errors';
import type { Actor, SyncAction } from '@orbit/shared/events';
import { scopes } from '@orbit/shared/events';
import type { Principal } from '@orbit/shared/policy';
import { assertCan } from '@orbit/shared/policy';
import { issueUrl } from '@orbit/shared/utils';
import { issueReminderInputSchema } from '@orbit/shared/validators';
import { principalActor } from '../activity/activity-service.ts';
import { type Executor, newId, requireRow } from '../internal.ts';
import { buildSyncAction } from '../realtime/publisher.ts';
import { nextSyncId } from '../sync/sync-id.ts';
import { getIssue } from './issue-service.ts';

const DUE_REMINDER_LIMIT = 100;
const REMINDER_ACTOR: Actor = { type: 'system', id: 'orbit', name: 'Orbit' };

type ReminderRow = typeof schema.issueReminder.$inferSelect;

export interface IssueReminder {
  readonly id: string;
  readonly remindAt: string;
}

export interface DueReminderOutcome {
  readonly delivered: number;
  readonly dropped: number;
  readonly failed: number;
  readonly actions: SyncAction[];
}

function reminderView(row: ReminderRow): IssueReminder {
  return { id: row.id, remindAt: row.remindAt.toISOString() };
}

function reminderAction(
  row: ReminderRow,
  action: 'update' | 'delete',
  syncId: number,
  actor: Actor,
): SyncAction {
  return buildSyncAction({
    syncId,
    organizationId: row.organizationId,
    scopes: [scopes.user(row.userId)],
    action,
    model: 'issue_reminder',
    modelId: row.id,
    data: {
      id: row.id,
      issueId: row.issueId,
      userId: row.userId,
      remindAt: row.remindAt.toISOString(),
      syncId,
    },
    actor,
  });
}

function ownReminder(principal: Principal, issueId: string) {
  return and(
    eq(schema.issueReminder.organizationId, principal.organizationId),
    eq(schema.issueReminder.issueId, issueId),
    eq(schema.issueReminder.userId, principal.userId),
  );
}

export async function getIssueReminder(
  principal: Principal,
  issueId: string,
): Promise<IssueReminder | null> {
  assertCan(principal, 'issue:read');
  const [row] = await db
    .select()
    .from(schema.issueReminder)
    .where(ownReminder(principal, issueId))
    .limit(1);
  return row === undefined ? null : reminderView(row);
}

export async function reminderPushReady(executor: Executor, userId: string): Promise<boolean> {
  if (pushVapidConfiguration() === null) return false;
  const [subscriptions] = await executor
    .select({ total: count() })
    .from(schema.notificationPushSubscription)
    .where(eq(schema.notificationPushSubscription.userId, userId));
  if ((subscriptions?.total ?? 0) === 0) return false;
  const preferences = await executor
    .select()
    .from(schema.notificationPreference)
    .where(
      and(
        eq(schema.notificationPreference.userId, userId),
        eq(schema.notificationPreference.channel, 'push'),
        eq(schema.notificationPreference.type, 'reminder_due'),
      ),
    );
  return isChannelEnabled(preferenceIndex(preferences), userId, 'push', 'reminder_due');
}

export async function setIssueReminder(
  principal: Principal,
  issueId: string,
  input: unknown,
): Promise<{ reminder: IssueReminder; pushReady: boolean; actions: SyncAction[] }> {
  assertCan(principal, 'issue:read');
  const remindAt = new Date(issueReminderInputSchema.parse(input).remindAt);
  if (remindAt <= new Date()) throw validationFailed('Choose a future time for the reminder.');

  const issue = await getIssue(principal, issueId);
  return await db.transaction(async (tx) => {
    const syncId = await nextSyncId(tx);
    const [saved] = await tx
      .insert(schema.issueReminder)
      .values({
        id: newId(),
        organizationId: principal.organizationId,
        issueId: issue.id,
        userId: principal.userId,
        remindAt,
        syncId,
      })
      .onConflictDoUpdate({
        target: [schema.issueReminder.issueId, schema.issueReminder.userId],
        set: { remindAt, syncId, updatedAt: sql`now()` },
      })
      .returning();
    const row = requireRow(saved, 'That reminder could not be saved.');
    return {
      reminder: reminderView(row),
      pushReady: await reminderPushReady(tx, principal.userId),
      actions: [reminderAction(row, 'update', syncId, await principalActor(tx, principal))],
    };
  });
}

export async function clearIssueReminder(
  principal: Principal,
  issueId: string,
): Promise<{ actions: SyncAction[] }> {
  assertCan(principal, 'issue:read');
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(schema.issueReminder)
      .where(ownReminder(principal, issueId))
      .returning();
    if (row === undefined) return { actions: [] };
    const syncId = await nextSyncId(tx);
    return {
      actions: [reminderAction(row, 'delete', syncId, await principalActor(tx, principal))],
    };
  });
}

async function deliverReminder(
  tx: Transaction,
  candidate: ReminderRow,
  now: Date,
): Promise<{ delivered: boolean; actions: SyncAction[] } | null> {
  const accessible = await lockNotificationSubjectAccess(tx, {
    organizationId: candidate.organizationId,
    userId: candidate.userId,
    subjectType: 'issue',
    subjectId: candidate.issueId,
  });
  const [claimed] = await tx
    .select()
    .from(schema.issueReminder)
    .where(and(eq(schema.issueReminder.id, candidate.id), lte(schema.issueReminder.remindAt, now)))
    .for('update', { skipLocked: true });
  if (claimed === undefined) return null;
  await tx.delete(schema.issueReminder).where(eq(schema.issueReminder.id, claimed.id));
  const cleared = reminderAction(claimed, 'delete', await nextSyncId(tx), REMINDER_ACTOR);
  const [issue] = await tx
    .select({ identifier: schema.issue.identifier, title: schema.issue.title })
    .from(schema.issue)
    .where(eq(schema.issue.id, claimed.issueId));
  if (!accessible || issue === undefined) return { delivered: false, actions: [cleared] };

  const outcome = await notifyMany(
    tx,
    [
      {
        organizationId: claimed.organizationId,
        type: 'reminder_due',
        reason: 'subscribed',
        actor: REMINDER_ACTOR,
        entityType: 'issue',
        entityId: claimed.issueId,
        userIds: [claimed.userId],
        title: `Reminder about ${issue.identifier}`,
        body: issue.title,
        url: issueUrl(issue.identifier),
        source: {
          sourceEventKey: `orbit-issue-reminder:${claimed.id}`,
          subjectType: 'issue',
          subjectKey: issueConversationKey(claimed.issueId, 'activity'),
          occurredAt: now,
          payload: {
            entityType: 'issue',
            entityId: claimed.issueId,
            subjectId: claimed.issueId,
          },
        },
      },
    ],
    { now },
  );
  return { delivered: true, actions: [cleared, ...outcome.actions] };
}

export async function deliverDueIssueReminders(
  database: Database = db,
  options: { readonly now?: Date; readonly limit?: number } = {},
): Promise<DueReminderOutcome> {
  const now = options.now ?? new Date();
  const due = await database
    .select()
    .from(schema.issueReminder)
    .where(lte(schema.issueReminder.remindAt, now))
    .orderBy(asc(schema.issueReminder.remindAt), asc(schema.issueReminder.id))
    .limit(options.limit ?? DUE_REMINDER_LIMIT);
  const actions: SyncAction[] = [];
  let delivered = 0;
  let dropped = 0;
  let failed = 0;
  for (const candidate of due) {
    try {
      const result = await database.transaction(
        async (tx) => await deliverReminder(tx, candidate, now),
      );
      if (result === null) continue;
      if (result.delivered) delivered += 1;
      else dropped += 1;
      actions.push(...result.actions);
    } catch (error: unknown) {
      failed += 1;
      console.error(`[orbit] issue reminder ${candidate.id} could not be delivered`, error);
    }
  }
  return { delivered, dropped, failed, actions };
}
