import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  addMember,
  createWorkspace,
  resetDatabase,
  type Workspace,
} from '@orbit/core/test-support';
import { db, eq, schema } from '@orbit/db';
import { mockSession } from '../../../../../tests-support.ts';

let workspace: Workspace;
let currentUserId = '';
let otherUserId = '';
const previousEnvironment = {
  PUSH_VAPID_SUBJECT: process.env['PUSH_VAPID_SUBJECT'],
  PUSH_VAPID_PUBLIC_KEY: process.env['PUSH_VAPID_PUBLIC_KEY'],
  PUSH_VAPID_PRIVATE_KEY: process.env['PUSH_VAPID_PRIVATE_KEY'],
};

mockSession(() => ({
  user: { id: currentUserId, name: 'Push test user', email: 'push@example.com' },
  session: { activeOrganizationId: workspace.organizationId },
}));
const { DELETE, GET, POST } = await import(
  '../../../../../src/app/api/notifications/push-subscriptions/route.ts'
);

afterAll(() => {
  for (const [key, value] of Object.entries(previousEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function request(method: string, body?: unknown): Request {
  return new Request('http://localhost:3000/api/notifications/push-subscriptions', {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function subscription(endpoint = 'https://fcm.googleapis.com/fcm/send/device-one') {
  return {
    endpoint,
    expirationTime: null,
    keys: { auth: 'A'.repeat(22), p256dh: 'A'.repeat(87) },
  };
}

beforeEach(async () => {
  await resetDatabase();
  workspace = await createWorkspace('Push');
  currentUserId = workspace.admin.userId;
  otherUserId = (await addMember(workspace, 'member')).principal.userId;
  process.env['PUSH_VAPID_SUBJECT'] = 'mailto:notifications@example.com';
  process.env['PUSH_VAPID_PUBLIC_KEY'] = 'A'.repeat(87);
  process.env['PUSH_VAPID_PRIVATE_KEY'] = 'A'.repeat(43);
});

describe('/api/notifications/push-subscriptions', () => {
  it('exposes only the public registration key', async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      available: true,
      publicKey: 'A'.repeat(87),
    });
  });

  it('registers a browser subscription and lets only its owner remove it', async () => {
    const saved = subscription();
    const created = await POST(request('POST', saved));

    expect(created.status).toBe(201);
    expect(
      await db
        .select({ endpoint: schema.notificationPushSubscription.endpoint })
        .from(schema.notificationPushSubscription)
        .where(eq(schema.notificationPushSubscription.userId, workspace.admin.userId)),
    ).toEqual([{ endpoint: saved.endpoint }]);

    currentUserId = otherUserId;
    const denied = await DELETE(request('DELETE', { endpoint: saved.endpoint }));
    expect(denied.status).toBe(200);
    expect(
      await db
        .select({ endpoint: schema.notificationPushSubscription.endpoint })
        .from(schema.notificationPushSubscription),
    ).toEqual([{ endpoint: saved.endpoint }]);

    currentUserId = workspace.admin.userId;
    const removed = await DELETE(request('DELETE', { endpoint: saved.endpoint }));
    expect(removed.status).toBe(200);
    expect(await db.select().from(schema.notificationPushSubscription)).toEqual([]);
  });

  it('rejects unsupported endpoints', async () => {
    const response = await POST(
      request('POST', subscription('https://not-a-push-provider.example.com/device')),
    );

    expect(response.status).toBe(422);
  });
});
