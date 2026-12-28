import { and, db, eq, schema, sql, type Transaction } from '@orbit/db';
import { conflict } from '@orbit/shared/errors';
import type { SyncAction } from '@orbit/shared/events';
import type { Principal } from '@orbit/shared/policy';
import { issueUrl, randomUUIDv7 } from '@orbit/shared/utils';
import { z } from 'zod';
import { type CreatedIssue, createSlackIssue } from './issue-service.ts';
import { createSlackProject, updateSlackProject } from './project-service.ts';

const captureInputSchema = z.object({
  principal: z.object({
    userId: z.string().min(1),
    organizationId: z.string().min(1),
    role: z.enum(['guest', 'contributor', 'member', 'admin']),
    teamIds: z.array(z.string().min(1)),
  }),
  integrationId: z.string().min(1),
  captureId: z.string().min(1),
  claimToken: z.string().min(1),
  channelId: z.string().min(1),
  channelName: z.string().trim().min(2).max(120),
  teamId: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(500000),
  appUrl: z.url(),
  assigneeWarning: z.string().max(500).optional(),
  assigneeId: z.string().min(1).nullable().optional(),
});

function escapeSlackText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface SlackCapturedIssue {
  readonly created: CreatedIssue;
  readonly actions: SyncAction[];
  readonly projectId: string;
}

async function repairPrivateChannelProjectName(
  tx: Transaction,
  principal: Principal,
  parsed: z.infer<typeof captureInputSchema>,
  channelProject: {
    readonly projectId: string;
    readonly channelName: string;
    readonly projectName: string;
  },
): Promise<SyncAction[]> {
  if (channelProject.channelName !== 'privategroup' || parsed.channelName === 'privategroup') {
    return [];
  }
  const actions: SyncAction[] = [];
  if (channelProject.projectName === 'privategroup') {
    const renamedProject = await updateSlackProject(
      principal,
      channelProject.projectId,
      { name: parsed.channelName },
      tx,
    );
    actions.push(...renamedProject.actions);
  }
  await tx
    .update(schema.slackChannelProject)
    .set({ channelName: parsed.channelName, updatedAt: new Date() })
    .where(
      and(
        eq(schema.slackChannelProject.integrationId, parsed.integrationId),
        eq(schema.slackChannelProject.channelId, parsed.channelId),
        eq(schema.slackChannelProject.organizationId, principal.organizationId),
      ),
    );
  return actions;
}

export async function createSlackCapturedIssue(input: unknown): Promise<SlackCapturedIssue> {
  const parsed = captureInputSchema.parse(input);
  const principal: Principal = parsed.principal;
  return await db.transaction(async (tx) => {
    const [capture] = await tx
      .select({ id: schema.slackTaskCapture.id })
      .from(schema.slackTaskCapture)
      .where(
        and(
          eq(schema.slackTaskCapture.id, parsed.captureId),
          eq(schema.slackTaskCapture.organizationId, principal.organizationId),
          eq(schema.slackTaskCapture.integrationId, parsed.integrationId),
          eq(schema.slackTaskCapture.requesterUserId, principal.userId),
          eq(schema.slackTaskCapture.status, 'processing'),
          eq(schema.slackTaskCapture.claimToken, parsed.claimToken),
        ),
      )
      .for('update')
      .limit(1);
    if (capture === undefined) throw conflict('The Slack task capture is no longer active.');
    const lockKey = `${parsed.integrationId}:${parsed.channelId}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    const [channelProject] = await tx
      .select({
        projectId: schema.slackChannelProject.projectId,
        channelName: schema.slackChannelProject.channelName,
        projectName: schema.project.name,
      })
      .from(schema.slackChannelProject)
      .innerJoin(schema.project, eq(schema.project.id, schema.slackChannelProject.projectId))
      .where(
        and(
          eq(schema.slackChannelProject.integrationId, parsed.integrationId),
          eq(schema.slackChannelProject.channelId, parsed.channelId),
          eq(schema.slackChannelProject.organizationId, principal.organizationId),
        ),
      )
      .for('update')
      .limit(1);
    let projectId = channelProject?.projectId;
    const projectActions: SyncAction[] = [];
    if (projectId === undefined) {
      const createdProject = await createSlackProject(principal, { name: parsed.channelName }, tx);
      projectId = createdProject.project.id;
      projectActions.push(...createdProject.actions);
      await tx.insert(schema.slackChannelProject).values({
        id: randomUUIDv7(),
        organizationId: principal.organizationId,
        integrationId: parsed.integrationId,
        channelId: parsed.channelId,
        channelName: parsed.channelName,
        projectId,
      });
    }
    if (channelProject !== undefined) {
      projectActions.push(
        ...(await repairPrivateChannelProjectName(tx, principal, parsed, channelProject)),
      );
    }
    if (projectId === undefined || projectId.length === 0) {
      throw conflict('The Slack channel project is unavailable.');
    }
    const created = await createSlackIssue(
      principal,
      {
        teamId: parsed.teamId,
        projectId,
        title: parsed.title,
        description: parsed.description,
        ...(parsed.assigneeId === undefined ? {} : { assigneeId: parsed.assigneeId }),
      },
      tx,
    );
    const taskUrl = new URL(issueUrl(created.issue.identifier), parsed.appUrl).toString();
    const replyBlocks: Record<string, unknown>[] = [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `:white_check_mark: *Task created*\n<${taskUrl}|${created.issue.identifier}> ${escapeSlackText(created.issue.title)}`,
        },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            action_id: 'orbit_copy_url',
            text: { type: 'plain_text', text: 'Copy URL' },
            value: parsed.captureId,
          },
          {
            type: 'button',
            text: { type: 'plain_text', text: 'View task' },
            url: taskUrl,
            style: 'primary',
          },
        ],
      },
      ...(parsed.assigneeWarning === undefined
        ? []
        : [
            {
              type: 'context',
              elements: [{ type: 'plain_text', text: parsed.assigneeWarning }],
            },
          ]),
    ];
    const updatedCapture = await tx
      .update(schema.slackTaskCapture)
      .set({
        status: 'created',
        issueId: created.issue.id,
        selectedText: '',
        mentions: [],
        transcript: '',
        replyStatus: 'pending',
        replyText: `Task created: ${created.issue.identifier} ${created.issue.title}`,
        replyBlocks,
        error: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.slackTaskCapture.id, parsed.captureId),
          eq(schema.slackTaskCapture.status, 'processing'),
          eq(schema.slackTaskCapture.claimToken, parsed.claimToken),
        ),
      )
      .returning({ id: schema.slackTaskCapture.id });
    if (updatedCapture[0] === undefined) {
      throw conflict('The Slack task capture changed while creating the task.');
    }
    return {
      created,
      actions: [...projectActions, ...created.actions],
      projectId,
    };
  });
}
