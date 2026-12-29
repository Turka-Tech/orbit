import { beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { issueDetailSchema, issueReminderSavedSchema } from '@/lib/query/schemas.ts';
import {
  buildIssueRoutesWorld,
  contextFor,
  ISSUES_BASE,
  type IssueRoutesWorld,
  installRouteMocks,
  signInAs,
} from '../../../../../../tests-support-issue-routes.ts';

const issueRoute = await import('../../../../../../src/app/api/issues/[id]/route.ts');
const reminderRoute = await import('../../../../../../src/app/api/issues/[id]/reminder/route.ts');

let world: IssueRoutesWorld;

beforeAll(async () => {
  world = await buildIssueRoutesWorld();
});

beforeEach(() => {
  installRouteMocks();
  signInAs(world.admin);
});

async function put(issueId: string, body: unknown): Promise<Response> {
  return await reminderRoute.PUT(
    new Request(`${ISSUES_BASE}/${issueId}/reminder`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    contextFor(issueId),
  );
}

async function reminderInDetail() {
  const { id } = world.first;
  const response = await issueRoute.GET(new Request(`${ISSUES_BASE}/${id}`), contextFor(id));
  return issueDetailSchema.parse(await response.json()).reminder;
}

describe('/api/issues/[id]/reminder', () => {
  it('saves a reminder, shows it on the issue to its owner only, and removes it', async () => {
    const remindAt = new Date(Date.now() + 3_600_000).toISOString();
    const response = await put(world.first.id, { remindAt });

    expect(response.status).toBe(200);
    const saved = issueReminderSavedSchema.parse(await response.json());
    expect(saved.reminder.remindAt).toBe(remindAt);
    expect(await reminderInDetail()).toEqual(saved.reminder);

    signInAs(world.guest);
    expect(await reminderInDetail()).toBeNull();

    signInAs(world.admin);
    const { id } = world.first;
    const removed = await reminderRoute.DELETE(
      new Request(`${ISSUES_BASE}/${id}/reminder`, { method: 'DELETE' }),
      contextFor(id),
    );
    expect(removed.status).toBe(200);
    expect(await reminderInDetail()).toBeNull();
  });

  it('refuses a malformed or past time', async () => {
    expect((await put(world.first.id, { remindAt: 'soon' })).status).toBe(422);
    expect((await put(world.first.id, { remindAt: '2020-01-01T00:00:00.000Z' })).status).toBe(422);
  });

  it('hides an issue the caller cannot read', async () => {
    signInAs(world.outsider);
    const remindAt = new Date(Date.now() + 3_600_000).toISOString();
    expect((await put(world.hidden.id, { remindAt })).status).toBe(404);
  });
});
