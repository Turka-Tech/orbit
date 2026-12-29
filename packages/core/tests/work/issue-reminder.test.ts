import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { and, db, eq, schema } from '@orbit/db';
import { scopes } from '@orbit/shared/events';
import { randomUUIDv7 } from '@orbit/shared/utils';
import { catchUp } from '../../src/realtime/backfill.ts';
import {
  addMember,
  createWorkspace,
  resetDatabase,
  type Workspace,
} from '../../src/test-support.ts';
import {
  clearIssueReminder,
  deliverDueIssueReminders,
  getIssueReminder,
  setIssueReminder,
} from '../../src/work/issue-reminder-service.ts';
import { createIssue } from '../../src/work/issue-service.ts';

const HOUR_MS = 60 * 60_000;
const previousPushEnvironment = {
  PUSH_VAPID_SUBJECT: process.env['PUSH_VAPID_SUBJECT'],
  PUSH_VAPID_PUBLIC_KEY: process.env['PUSH_VAPID_PUBLIC_KEY'],
  PUSH_VAPID_PRIVATE_KEY: process.env['PUSH_VAPID_PRIVATE_KEY'],
};

let workspace: Workspace;
let grace: Awaited<ReturnType<typeof addMember>>;
let issueId: string;
let identifier: string;

afterAll(() => {
  for (const [key, value] of Object.entries(previousPushEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(async () => {
  process.env['PUSH_VAPID_SUBJECT'] = 'mailto:notifications@example.com';
  process.env['PUSH_VAPID_PUBLIC_KEY'] = 'A'.repeat(87);
  process.env['PUSH_VAPID_PRIVATE_KEY'] = 'A'.repeat(43);
  await resetDatabase();
  workspace = await createWorkspace('Nova');
  grace = await addMember(workspace, 'member', { name: 'Grace' });
  const { issue } = await createIssue(workspace.admin, {
    teamId: workspace.teamId,
    title: 'Ship the hub',
  });
  issueId = issue.id;
  identifier = issue.identifier;
});

function fromNow(hours: number): Date {
  return new Date(Date.now() + hours * HOUR_MS);
}

async function remindGrace(hours: number) {
  return await setIssueReminder(grace.principal, issueId, {
    remindAt: fromNow(hours).toISOString(),
  });
}

async function reminderNotifications() {
  return await db
    .select()
    .from(schema.notification)
    .where(eq(schema.notification.type, 'reminder_due'));
}

async function subscribeGraceToPush(): Promise<void> {
  await db.insert(schema.notificationPushSubscription).values({
    id: randomUUIDv7(),
    userId: grace.user.id,
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUIDv7()}`,
    p256dh: 'A'.repeat(87),
    auth: 'A'.repeat(22),
  });
}

async function disableReminderPush(): Promise<void> {
  await db.insert(schema.notificationPreference).values({
    id: randomUUIDv7(),
    userId: grace.user.id,
    channel: 'push',
    type: 'reminder_due',
    enabled: false,
  });
}

describe('setting a reminder', () => {
  it('keeps one private reminder per person and moves it when set again', async () => {
    const first = await remindGrace(1);
    const second = await remindGrace(3);

    expect(second.reminder.id).toBe(first.reminder.id);
    expect(await getIssueReminder(grace.principal, issueId)).toEqual(second.reminder);
    expect(await getIssueReminder(workspace.admin, issueId)).toBeNull();
    expect(second.actions.map((action) => action.scopes)).toEqual([[scopes.user(grace.user.id)]]);
  });

  it('refuses a time that has already passed', async () => {
    await expect(remindGrace(-1)).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('refuses an issue the person cannot read', async () => {
    const outsider = await addMember(workspace, 'member', { name: 'Odie', teamIds: [] });
    await expect(
      setIssueReminder(outsider.principal, issueId, { remindAt: fromNow(1).toISOString() }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('says whether push can reach the person', async () => {
    expect((await remindGrace(1)).pushReady).toBe(false);
    await subscribeGraceToPush();
    expect((await remindGrace(1)).pushReady).toBe(true);
    await disableReminderPush();
    expect((await remindGrace(1)).pushReady).toBe(false);
  });

  it('replays to its owner alone after a reconnect', async () => {
    const { reminder } = await remindGrace(1);
    const remindersFor = async (principal: typeof grace.principal) =>
      (await catchUp(principal, 0)).actions
        .filter((action) => action.model === 'issue_reminder')
        .map((action) => action.modelId);

    expect(await remindersFor(grace.principal)).toEqual([reminder.id]);
    expect(await remindersFor(workspace.admin)).toEqual([]);
  });
});

describe('delivering due reminders', () => {
  it('waits until the reminder is due', async () => {
    await remindGrace(2);
    const outcome = await deliverDueIssueReminders(db, { now: fromNow(1) });

    expect(outcome).toMatchObject({ delivered: 0, dropped: 0, failed: 0, actions: [] });
    expect(await getIssueReminder(grace.principal, issueId)).not.toBeNull();
  });

  it('notifies the owner once, queues browser push and clears the reminder', async () => {
    await subscribeGraceToPush();
    const { reminder } = await remindGrace(1);
    const outcome = await deliverDueIssueReminders(db, { now: fromNow(2) });
    const again = await deliverDueIssueReminders(db, { now: fromNow(2) });

    expect(outcome).toMatchObject({ delivered: 1, dropped: 0, failed: 0 });
    expect(again.delivered).toBe(0);
    const rows = await reminderNotifications();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: grace.user.id,
      title: `Reminder about ${identifier}`,
      body: 'Ship the hub',
      url: `/issue/${identifier}`,
    });
    const pushes = await db
      .select()
      .from(schema.notificationDelivery)
      .where(eq(schema.notificationDelivery.channel, 'push'));
    expect(pushes.map((push) => push.notificationId)).toEqual(rows.map((row) => row.id));
    expect(await getIssueReminder(grace.principal, issueId)).toBeNull();
    expect(outcome.actions).toContainEqual(
      expect.objectContaining({
        model: 'issue_reminder',
        modelId: reminder.id,
        action: 'delete',
        scopes: [scopes.user(grace.user.id)],
      }),
    );
  });

  it('delivers once when two workers run together', async () => {
    await remindGrace(1);
    const now = fromNow(2);
    const outcomes = await Promise.all([
      deliverDueIssueReminders(db, { now }),
      deliverDueIssueReminders(db, { now }),
    ]);

    expect(outcomes.reduce((total, outcome) => total + outcome.delivered, 0)).toBe(1);
    expect(await reminderNotifications()).toHaveLength(1);
  });

  it('can remind again about the same issue after the first one fired', async () => {
    await remindGrace(1);
    await deliverDueIssueReminders(db, { now: fromNow(2) });
    await remindGrace(1);
    await deliverDueIssueReminders(db, { now: fromNow(2) });

    expect(await reminderNotifications()).toHaveLength(2);
  });

  it('drops the reminder when its owner lost access to the issue', async () => {
    await remindGrace(1);
    await db
      .delete(schema.teamMember)
      .where(
        and(
          eq(schema.teamMember.userId, grace.user.id),
          eq(schema.teamMember.teamId, workspace.teamId),
        ),
      );
    const outcome = await deliverDueIssueReminders(db, { now: fromNow(2) });

    expect(outcome).toMatchObject({ delivered: 0, dropped: 1, failed: 0 });
    expect(await reminderNotifications()).toHaveLength(0);
    expect(await db.select().from(schema.issueReminder)).toHaveLength(0);
  });

  it('does not fire a reminder that was removed', async () => {
    await remindGrace(1);
    const { actions } = await clearIssueReminder(grace.principal, issueId);
    const outcome = await deliverDueIssueReminders(db, { now: fromNow(2) });

    expect(actions.map((action) => action.action)).toEqual(['delete']);
    expect(outcome.delivered).toBe(0);
    expect((await clearIssueReminder(grace.principal, issueId)).actions).toEqual([]);
  });
});
