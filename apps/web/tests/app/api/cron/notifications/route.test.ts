import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { SyncAction } from '@orbit/shared/events';
import { CRON_SCHEDULE } from '@/lib/cloudflare/cron-schedule.ts';

const SECRET = 'a-notifications-cron-secret-that-is-long-enough';
const previousSecret = process.env['CRON_SECRET'];
const core = await import('@orbit/core');
const services = await import('@orbit/services');
const published: SyncAction[][] = [];
const publishDeltas = mock((actions: SyncAction[]) => {
  published.push([...actions]);
  return Promise.resolve();
});
const deliverWeeklyReports = mock(() => Promise.resolve({ delivered: 0, failed: 0 }));
const deliverPendingSlackDms = mock(() => Promise.resolve(3));
const deliverPendingSlackChannels = mock(() => Promise.resolve(2));
const deliverPendingSlackTaskCaptures = mock(() => Promise.resolve({ processed: 0, replied: 0 }));
const deliverPendingNotificationEmails = mock(() => Promise.resolve(5));
const deliverPendingPushNotifications = mock(() => Promise.resolve(1));
const deliverDueIssueReminders = mock(() =>
  Promise.resolve({ delivered: 1, dropped: 0, failed: 0, actions: [] as SyncAction[] }),
);
const wakeDueNotificationConversations = mock(() =>
  Promise.resolve({ woken: 0, stale: 0, changes: [] }),
);
const notificationConversationActions = mock(() => Promise.resolve([]));
const previousProviderEnv = {
  RESEND_API_KEY: process.env['RESEND_API_KEY'],
  EMAIL_FROM: process.env['EMAIL_FROM'],
  NOTIFICATION_PROVIDERS_PAUSED: process.env['NOTIFICATION_PROVIDERS_PAUSED'],
  PUSH_VAPID_SUBJECT: process.env['PUSH_VAPID_SUBJECT'],
  PUSH_VAPID_PUBLIC_KEY: process.env['PUSH_VAPID_PUBLIC_KEY'],
  PUSH_VAPID_PRIVATE_KEY: process.env['PUSH_VAPID_PRIVATE_KEY'],
};
const reconcilePendingGithubWork = mock(() =>
  Promise.resolve({
    processed: 4,
    checkHeads: 2,
    pullRequests: 2,
    accepted: 3,
    retryScheduled: 1,
    failed: 0,
    actions: [] as SyncAction[],
  }),
);
const previousSlackEnabled = process.env['SLACK_ENABLED'];
const previousGithubAppId = process.env['GITHUB_APP_ID'];
const previousGithubPrivateKey = process.env['GITHUB_APP_PRIVATE_KEY'];

mock.module('@orbit/core', () => ({
  ...core,
  deliverDueIssueReminders,
  deliverWeeklyReports,
  deliverPendingSlackDms,
  deliverPendingSlackChannels,
  deliverPendingNotificationEmails,
  deliverPendingPushNotifications,
  publishDeltas,
}));
mock.module('@orbit/services', () => ({
  ...services,
  reconcilePendingGithubWork,
  wakeDueNotificationConversations,
  notificationConversationActions,
}));
mock.module('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
mock.module('@/lib/integrations/slack-task-capture.ts', () => ({
  deliverPendingSlackTaskCaptures,
}));

const { GET, maxDuration } = await import('../../../../../src/app/api/cron/notifications/route.ts');

afterAll(() => {
  for (const [key, value] of Object.entries(previousProviderEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (previousSecret === undefined) delete process.env['CRON_SECRET'];
  else process.env['CRON_SECRET'] = previousSecret;
  if (previousSlackEnabled === undefined) delete process.env['SLACK_ENABLED'];
  else process.env['SLACK_ENABLED'] = previousSlackEnabled;
  if (previousGithubAppId === undefined) delete process.env['GITHUB_APP_ID'];
  else process.env['GITHUB_APP_ID'] = previousGithubAppId;
  if (previousGithubPrivateKey === undefined) delete process.env['GITHUB_APP_PRIVATE_KEY'];
  else process.env['GITHUB_APP_PRIVATE_KEY'] = previousGithubPrivateKey;
  mock.module('@orbit/core', () => core);
  mock.module('@orbit/services', () => services);
});

function request(authorization?: string): Request {
  const headers = new Headers();
  if (authorization !== undefined) headers.set('authorization', authorization);
  return new Request('http://localhost:3000/api/cron/notifications', { headers });
}

beforeEach(() => {
  process.env['RESEND_API_KEY'] = 'test-resend';
  process.env['EMAIL_FROM'] = 'Orbit <notifications@example.com>';
  process.env['NOTIFICATION_PROVIDERS_PAUSED'] = 'false';
  deliverWeeklyReports.mockClear();
  deliverPendingSlackChannels.mockClear();
  deliverPendingSlackTaskCaptures.mockClear();
  deliverPendingNotificationEmails.mockClear();
  deliverPendingPushNotifications.mockClear();
  delete process.env['PUSH_VAPID_SUBJECT'];
  delete process.env['PUSH_VAPID_PUBLIC_KEY'];
  delete process.env['PUSH_VAPID_PRIVATE_KEY'];
  wakeDueNotificationConversations.mockClear();
  deliverDueIssueReminders.mockClear();
  process.env['CRON_SECRET'] = SECRET;
  process.env['SLACK_ENABLED'] = 'true';
  process.env['GITHUB_APP_ID'] = '4514311';
  process.env['GITHUB_APP_PRIVATE_KEY'] = 'private-key';
  deliverPendingSlackDms.mockClear();
  deliverPendingSlackDms.mockImplementation(() => Promise.resolve(3));
  publishDeltas.mockClear();
  published.length = 0;
  reconcilePendingGithubWork.mockClear();
  reconcilePendingGithubWork.mockImplementation(() =>
    Promise.resolve({
      processed: 4,
      checkHeads: 2,
      pullRequests: 2,
      accepted: 3,
      retryScheduled: 1,
      failed: 0,
      actions: [] as SyncAction[],
    }),
  );
});

describe('GET /api/cron/notifications', () => {
  it('runs the durable Slack DM worker across every organization', async () => {
    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      delivered: 10,
      providers: { slackDms: 3, slackChannels: 2, emails: 5, pushes: 0 },
      weekly: { delivered: 0, failed: 0 },
      slackTasks: { processed: 0, replied: 0 },
      reminders: { delivered: 1, dropped: 0, failed: 0 },
      snoozes: { woken: 0, stale: 0 },
      github: {
        configured: true,
        processed: 4,
        checkHeads: 2,
        pullRequests: 2,
        accepted: 3,
        retryScheduled: 1,
        failed: 0,
      },
    });
    expect(deliverWeeklyReports).toHaveBeenCalledTimes(1);
    expect(deliverPendingSlackDms).toHaveBeenCalledTimes(1);
    expect(deliverPendingSlackChannels).toHaveBeenCalledTimes(1);
    expect(deliverPendingSlackTaskCaptures).toHaveBeenCalledTimes(1);
    expect(deliverPendingNotificationEmails).toHaveBeenCalledTimes(1);
    expect(deliverPendingPushNotifications).not.toHaveBeenCalled();
    expect(reconcilePendingGithubWork).toHaveBeenCalledTimes(1);
  });

  it('does not run Slack delivery when the integration is disabled', async () => {
    process.env['SLACK_ENABLED'] = 'false';

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      delivered: 5,
      providers: { slackDms: 0, slackChannels: 0, emails: 5, pushes: 0 },
      weekly: { delivered: 0, failed: 0 },
      slackTasks: { processed: 0, replied: 0 },
      reminders: { delivered: 1, dropped: 0, failed: 0 },
      snoozes: { woken: 0, stale: 0 },
      github: {
        configured: true,
        processed: 4,
        checkHeads: 2,
        pullRequests: 2,
        accepted: 3,
        retryScheduled: 1,
        failed: 0,
      },
    });
    expect(deliverPendingSlackDms).not.toHaveBeenCalled();
    expect(deliverPendingSlackTaskCaptures).not.toHaveBeenCalled();
    expect(reconcilePendingGithubWork).toHaveBeenCalledTimes(1);
  });

  it('runs push delivery only when valid VAPID keys are configured', async () => {
    process.env['PUSH_VAPID_SUBJECT'] = 'mailto:notifications@example.com';
    process.env['PUSH_VAPID_PUBLIC_KEY'] = 'A'.repeat(87);
    process.env['PUSH_VAPID_PRIVATE_KEY'] = 'A'.repeat(43);

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(deliverPendingPushNotifications).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({
      delivered: 11,
      providers: { pushes: 1 },
    });
  });

  it('turns due reminders into notifications before the push sweep starts', async () => {
    process.env['PUSH_VAPID_SUBJECT'] = 'mailto:notifications@example.com';
    process.env['PUSH_VAPID_PUBLIC_KEY'] = 'A'.repeat(87);
    process.env['PUSH_VAPID_PRIVATE_KEY'] = 'A'.repeat(43);
    const order: string[] = [];
    deliverDueIssueReminders.mockImplementationOnce(async () => {
      await Bun.sleep(5);
      order.push('reminders');
      return { delivered: 1, dropped: 0, failed: 0, actions: [] };
    });
    deliverPendingPushNotifications.mockImplementationOnce(() => {
      order.push('push');
      return Promise.resolve(1);
    });

    await GET(request(`Bearer ${SECRET}`));

    expect(order).toEqual(['reminders', 'push']);
  });

  it('publishes reconciliation-created inbox actions after the worker commits', async () => {
    const action: SyncAction = {
      syncId: 41,
      organizationId: 'org-1',
      scopes: ['user:user-1'],
      action: 'insert',
      model: 'notification',
      modelId: 'notification-1',
      data: { title: 'Checks failed' },
      actor: { type: 'integration', id: 'github', name: 'GitHub' },
      at: '2026-09-01T00:00:00.000Z',
    };
    reconcilePendingGithubWork.mockImplementationOnce(() =>
      Promise.resolve({
        processed: 1,
        checkHeads: 1,
        pullRequests: 0,
        accepted: 1,
        retryScheduled: 0,
        failed: 0,
        actions: [action],
      }),
    );

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(published).toEqual([[action]]);
    expect(await response.json()).toEqual({
      delivered: 10,
      providers: { slackDms: 3, slackChannels: 2, emails: 5, pushes: 0 },
      weekly: { delivered: 0, failed: 0 },
      slackTasks: { processed: 0, replied: 0 },
      reminders: { delivered: 1, dropped: 0, failed: 0 },
      snoozes: { woken: 0, stale: 0 },
      github: {
        configured: true,
        processed: 1,
        checkHeads: 1,
        pullRequests: 0,
        accepted: 1,
        retryScheduled: 0,
        failed: 0,
      },
    });
  });

  it('reports GitHub reconciliation as unconfigured without app credentials', async () => {
    delete process.env['GITHUB_APP_PRIVATE_KEY'];

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      delivered: 10,
      providers: { slackDms: 3, slackChannels: 2, emails: 5, pushes: 0 },
      weekly: { delivered: 0, failed: 0 },
      slackTasks: { processed: 0, replied: 0 },
      reminders: { delivered: 1, dropped: 0, failed: 0 },
      snoozes: { woken: 0, stale: 0 },
      github: {
        configured: false,
        processed: 0,
        checkHeads: 0,
        pullRequests: 0,
        accepted: 0,
        retryScheduled: 0,
        failed: 0,
      },
    });
    expect(reconcilePendingGithubWork).not.toHaveBeenCalled();
  });

  it('refuses a request without authorization', async () => {
    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(deliverPendingSlackDms).not.toHaveBeenCalled();
    expect(reconcilePendingGithubWork).not.toHaveBeenCalled();
  });

  it('pauses provider contact without disabling GitHub reconciliation or snooze wakes', async () => {
    process.env['NOTIFICATION_PROVIDERS_PAUSED'] = 'true';
    const response = await GET(request(`Bearer ${SECRET}`));
    expect(response.status).toBe(200);
    expect(deliverPendingSlackDms).not.toHaveBeenCalled();
    expect(deliverPendingSlackChannels).not.toHaveBeenCalled();
    expect(deliverPendingNotificationEmails).not.toHaveBeenCalled();
    expect(deliverWeeklyReports).not.toHaveBeenCalled();
    expect(reconcilePendingGithubWork).toHaveBeenCalledTimes(1);
    expect(wakeDueNotificationConversations).toHaveBeenCalledTimes(1);
  });

  it('refuses the wrong secret', async () => {
    const response = await GET(request('Bearer definitely-not-the-notifications-secret'));

    expect(response.status).toBe(401);
    expect(deliverPendingSlackDms).not.toHaveBeenCalled();
    expect(reconcilePendingGithubWork).not.toHaveBeenCalled();
  });

  it('refuses everything when no secret is configured', async () => {
    delete process.env['CRON_SECRET'];

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(503);
    expect(deliverPendingSlackDms).not.toHaveBeenCalled();
    expect(reconcilePendingGithubWork).not.toHaveBeenCalled();
  });

  it('reserves enough runtime for repeated bounded delivery batches', () => {
    expect(maxDuration).toBe(300);
  });
});

describe('notification delivery schedule', () => {
  it('runs every minute', () => {
    const schedule = Object.entries(CRON_SCHEDULE).find(([, paths]) =>
      paths.includes('/api/cron/notifications'),
    );
    expect(schedule?.[0]).toBe('* * * * *');
  });
});
