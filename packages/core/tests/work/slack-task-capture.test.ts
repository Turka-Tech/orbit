import { beforeEach, describe, expect, it } from 'bun:test';
import { db, eq, schema } from '@orbit/db';
import { newId } from '../../src/internal.ts';
import {
  addMember,
  createWorkspace,
  resetDatabase,
  type Workspace,
} from '../../src/test-support.ts';
import { createIssue } from '../../src/work/issue-service.ts';
import { createSlackCapturedIssue } from '../../src/work/slack-task-capture.ts';

let workspace: Workspace;

beforeEach(async () => {
  await resetDatabase();
  workspace = await createWorkspace('SlackCapture');
});

async function installSlack(): Promise<string> {
  const [integration] = await db
    .insert(schema.integration)
    .values({
      id: newId(),
      organizationId: workspace.organizationId,
      provider: 'slack',
      externalId: 'T-CAPTURE',
      config: { slackTeamId: 'T-CAPTURE' },
      credentials: { botToken: 'xoxb-test' },
      connectedById: workspace.admin.userId,
    })
    .returning({ id: schema.integration.id });
  if (integration === undefined) throw new Error('Slack integration fixture was not created.');
  return integration.id;
}

async function insertCapture(integrationId: string, requesterUserId: string): Promise<string> {
  const id = newId();
  await db.insert(schema.slackTaskCapture).values({
    id,
    organizationId: workspace.organizationId,
    integrationId,
    slackTeamId: 'T-CAPTURE',
    channelId: 'C-PAYMENTS',
    channelName: 'payments-issues',
    messageTs: '1720000000.000001',
    threadTs: '1720000000.000001',
    triggerId: newId(),
    requesterSlackUserId: 'U-CREATOR',
    requesterUserId,
    title: 'Fix checkout validation',
    status: 'processing',
    claimToken: `claim-${id}`,
  });
  return id;
}

describe('createSlackCapturedIssue', () => {
  it('lets a member create a task from Slack and reuses the channel project', async () => {
    const { principal } = await addMember(workspace, 'member');
    const integrationId = await installSlack();
    const firstCaptureId = await insertCapture(integrationId, principal.userId);
    const first = await createSlackCapturedIssue({
      principal,
      integrationId,
      captureId: firstCaptureId,
      claimToken: `claim-${firstCaptureId}`,
      channelId: 'C-PAYMENTS',
      channelName: 'payments-issues',
      teamId: workspace.teamId,
      title: 'Fix checkout validation',
      description: 'Slack thread transcript',
      appUrl: 'https://orbit.example.com',
      assigneeId: null,
    });
    const firstIssue = first.created.issue;
    const triage = workspace.states.find((state) => state.name === 'Triage');
    if (triage === undefined) throw new Error('The workspace has no Triage state.');
    expect(firstIssue.creatorId).toBe(principal.userId);
    expect(firstIssue.assigneeId).toBeNull();
    expect(firstIssue.stateId).toBe(triage.id);

    const secondCaptureId = await insertCapture(integrationId, principal.userId);
    const second = await createSlackCapturedIssue({
      principal,
      integrationId,
      captureId: secondCaptureId,
      claimToken: `claim-${secondCaptureId}`,
      channelId: 'C-PAYMENTS',
      channelName: 'payments-issues',
      teamId: workspace.teamId,
      title: 'Another checkout task',
      description: 'Another Slack thread',
      appUrl: 'https://orbit.example.com',
    });
    expect(second.created.issue.projectId).toBe(first.projectId);
    expect(second.created.issue.assigneeId).toBe(principal.userId);
    const projects = await db
      .select({ name: schema.project.name })
      .from(schema.project)
      .where(eq(schema.project.id, first.projectId));
    expect(projects[0]?.name).toBe('payments-issues');
    await expect(
      createIssue(principal, { teamId: workspace.teamId, title: 'Portal task' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });
});
