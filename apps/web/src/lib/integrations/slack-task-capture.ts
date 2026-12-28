import { createSlackCapturedIssue, listTeams, resolvePrincipal } from '@orbit/core';
import { and, db, eq, inArray, lt, or, schema, sql } from '@orbit/db';
import { linkSlackUserToMember, resolveSlackContext, SlackClient } from '@orbit/services';
import { DomainError } from '@orbit/shared/errors';
import { issueUrl, randomUUIDv7 } from '@orbit/shared/utils';
import { after } from 'next/server';
import { z } from 'zod';
import { publish } from '@/lib/api/publish.ts';

const messageShortcutSchema = z.object({
  type: z.literal('message_action'),
  callback_id: z.literal('orbit_create_task'),
  trigger_id: z.string().min(1).max(256),
  team: z.object({ id: z.string().min(1).max(64) }),
  user: z.object({ id: z.string().min(1).max(64) }),
  channel: z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(120) }),
  message: z.object({
    ts: z.string().min(1).max(32),
    thread_ts: z.string().min(1).max(32).optional(),
    text: z
      .string()
      .max(500000)
      .nullish()
      .transform((text) => text ?? ''),
  }),
});

const submissionSchema = z.object({
  type: z.literal('view_submission'),
  team: z.object({ id: z.string().min(1).max(64) }),
  user: z.object({ id: z.string().min(1).max(64) }),
  view: z.object({
    callback_id: z.literal('orbit_slack_task_submit'),
    private_metadata: z.string().min(1).max(128),
    state: z.object({
      values: z.record(
        z.string(),
        z.record(
          z.string(),
          z
            .object({
              value: z.string().max(200).optional(),
              selected_option: z.object({ value: z.string() }).optional(),
            })
            .passthrough(),
        ),
      ),
    }),
  }),
});

const blockActionSchema = z.object({
  type: z.literal('block_actions'),
  team: z.object({ id: z.string().min(1).max(64) }),
  user: z.object({ id: z.string().min(1).max(64) }),
  channel: z.object({ id: z.string().min(1).max(64) }),
  actions: z
    .array(z.object({ action_id: z.string().max(128), value: z.string().max(128).optional() }))
    .min(1),
});

export const slackInteractionSchema = z.discriminatedUnion('type', [
  messageShortcutSchema,
  submissionSchema,
  blockActionSchema,
]);

type SlackInteraction = z.infer<typeof slackInteractionSchema>;
type MessageShortcut = z.infer<typeof messageShortcutSchema>;
type SlackClientInstance = InstanceType<typeof SlackClient>;

interface SlackWorkspaceContext {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly client: SlackClientInstance;
}

async function workspaceContext(slackTeamId: string): Promise<SlackWorkspaceContext | null> {
  const rows = await db
    .select({ organizationId: schema.integration.organizationId })
    .from(schema.integration)
    .where(
      and(
        eq(schema.integration.provider, 'slack'),
        or(
          eq(schema.integration.externalId, slackTeamId),
          sql`${schema.integration.config} ->> 'slackTeamId' = ${slackTeamId}`,
        ),
      ),
    )
    .limit(1);
  const integration = rows[0];
  if (integration === undefined) return null;
  const context = await resolveSlackContext(db, integration.organizationId, 'default');
  if (context === null || context.token === null || context.reauthorize) return null;
  return {
    organizationId: integration.organizationId,
    integrationId: context.integrationId,
    client: new SlackClient({ token: context.token }),
  };
}

async function linkedSlackUser(
  client: SlackClientInstance,
  integrationId: string,
  organizationId: string,
  slackUserId: string,
): Promise<{ readonly userId: string; readonly displayName: string } | null> {
  const slackUser = await client.userInfo(slackUserId);
  if (slackUser === null) return null;
  return await linkSlackUserToMember(db, { organizationId, integrationId, slackUser });
}

function mentionsIn(text: string): string[] {
  const matches = text.matchAll(/<@([A-Z0-9]+)(?:\|[^>]+)?>/g);
  return [...new Set([...matches].map((match) => match[1]).filter((id) => id !== undefined))];
}

export function suggestedSlackTaskTitle(text: string): string {
  const line = text
    .split(/\r?\n/, 1)[0]
    ?.replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (line === undefined || line.length === 0) return '';
  const sentenceEnd = line.search(/[.!?]\s/);
  const candidate = sentenceEnd >= 0 ? line.slice(0, sentenceEnd + 1) : line;
  return candidate.slice(0, 200).trim();
}

function failureBlocks(message: string): Record<string, unknown>[] {
  const safeMessage = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: `:x: *Task creation failed*\n${safeMessage}` },
    },
  ];
}

async function saveFailure(
  captureId: string,
  message: string,
  statuses: readonly string[] = ['processing'],
  claimToken?: string,
): Promise<void> {
  await db
    .update(schema.slackTaskCapture)
    .set({
      status: 'failed',
      replyStatus: 'pending',
      replyText: `Task creation failed. ${message}`,
      replyBlocks: failureBlocks(message),
      error: message,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.slackTaskCapture.id, captureId),
        inStatus(statuses),
        ...(claimToken === undefined ? [] : [eq(schema.slackTaskCapture.claimToken, claimToken)]),
      ),
    );
}

function inStatus(statuses: readonly string[]) {
  return inArray(schema.slackTaskCapture.status, [...statuses]);
}

function failureMessage(error: unknown): string {
  if (error instanceof DomainError) return error.message;
  return 'Orbit could not save the task. Please try again or contact an Orbit admin.';
}

async function insertCapture(input: {
  readonly shortcut: MessageShortcut;
  readonly workspace: SlackWorkspaceContext;
  readonly requesterUserId: string | null;
  readonly title: string;
  readonly teamId: string | null;
  readonly status: 'pending' | 'awaiting_input' | 'failed';
  readonly error?: string;
}): Promise<{ readonly id: string; readonly inserted: boolean }> {
  const { shortcut, workspace } = input;
  const captureId = randomUUIDv7();
  const messageText = shortcut.message.text;
  const values = {
    id: captureId,
    organizationId: workspace.organizationId,
    integrationId: workspace.integrationId,
    slackTeamId: shortcut.team.id,
    channelId: shortcut.channel.id,
    channelName: shortcut.channel.name,
    messageTs: shortcut.message.ts,
    threadTs: shortcut.message.thread_ts ?? shortcut.message.ts,
    triggerId: shortcut.trigger_id,
    requesterSlackUserId: shortcut.user.id,
    requesterUserId: input.requesterUserId,
    selectedText: messageText,
    title: input.title,
    mentions: mentionsIn(messageText),
    ...(input.teamId === null ? {} : { teamId: input.teamId }),
    status: input.status,
    ...(input.error === undefined
      ? {}
      : {
          replyStatus: 'pending',
          replyText: `Task creation failed. ${input.error}`,
          replyBlocks: failureBlocks(input.error),
          error: input.error,
        }),
  };
  const inserted = await db
    .insert(schema.slackTaskCapture)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: schema.slackTaskCapture.id });
  if (inserted[0] !== undefined) return { id: inserted[0].id, inserted: true };
  const existing = await db
    .select({ id: schema.slackTaskCapture.id })
    .from(schema.slackTaskCapture)
    .where(eq(schema.slackTaskCapture.triggerId, shortcut.trigger_id))
    .limit(1);
  const capture = existing[0];
  if (capture === undefined) throw new Error('The Slack task capture was not saved.');
  return { id: capture.id, inserted: false };
}

function taskModal(input: {
  readonly captureId: string;
  readonly title: string;
  readonly teams: readonly { readonly id: string; readonly name: string }[];
}): Record<string, unknown> {
  const blocks: Record<string, unknown>[] = [
    {
      type: 'input',
      block_id: 'title',
      label: { type: 'plain_text', text: 'Task title' },
      hint: { type: 'plain_text', text: 'The selected message and its thread are included.' },
      element: {
        type: 'plain_text_input',
        action_id: 'value',
        ...(input.title.length === 0 ? {} : { initial_value: input.title }),
      },
    },
  ];
  if (input.teams.length > 1) {
    const options = input.teams.map((team) => ({
      text: { type: 'plain_text', text: team.name },
      value: team.id,
    }));
    const first = options[0];
    blocks.push({
      type: 'input',
      block_id: 'team',
      label: { type: 'plain_text', text: 'Team' },
      element: {
        type: 'static_select',
        action_id: 'value',
        options,
        ...(first === undefined ? {} : { initial_option: first }),
      },
    });
  }
  return {
    type: 'modal',
    callback_id: 'orbit_slack_task_submit',
    private_metadata: input.captureId,
    title: { type: 'plain_text', text: 'Create Orbit task' },
    submit: { type: 'plain_text', text: 'Create task' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks,
  };
}

export async function handleSlackMessageShortcut(value: unknown, appUrl: string): Promise<void> {
  const parsed = messageShortcutSchema.safeParse(value);
  if (!parsed.success) return;
  const shortcut = parsed.data;
  const workspace = await workspaceContext(shortcut.team.id);
  if (workspace === null) return;
  let user: { readonly userId: string; readonly displayName: string } | null = null;
  try {
    user = await linkedSlackUser(
      workspace.client,
      workspace.integrationId,
      workspace.organizationId,
      shortcut.user.id,
    );
  } catch {
    user = null;
  }
  if (user === null) {
    const error =
      'Sign in to Orbit and verify the same email address used in Slack before creating tasks.';
    const capture = await insertCapture({
      shortcut,
      workspace,
      requesterUserId: null,
      title: suggestedSlackTaskTitle(shortcut.message.text),
      teamId: null,
      status: 'failed',
      error,
    });
    if (capture.inserted) after(async () => await deliverSlackTaskReply(capture.id));
    return;
  }
  const principal = await resolvePrincipal(user.userId, workspace.organizationId);
  const teams = await listTeams(principal);
  if (teams.length === 0) {
    const error =
      'You do not have access to an Orbit team. Ask an Orbit admin to add you to a team.';
    const capture = await insertCapture({
      shortcut,
      workspace,
      requesterUserId: user.userId,
      title: suggestedSlackTaskTitle(shortcut.message.text),
      teamId: null,
      status: 'failed',
      error,
    });
    if (capture.inserted) after(async () => await deliverSlackTaskReply(capture.id));
    return;
  }
  const title = suggestedSlackTaskTitle(shortcut.message.text);
  const needsInput = title.length === 0 || teams.length > 1;
  const capture = await insertCapture({
    shortcut,
    workspace,
    requesterUserId: user.userId,
    title,
    teamId: teams.length === 1 ? (teams[0]?.id ?? null) : null,
    status: needsInput ? 'awaiting_input' : 'pending',
  });
  if (!capture.inserted) return;
  if (needsInput) {
    try {
      await workspace.client.openView(
        shortcut.trigger_id,
        taskModal({
          captureId: capture.id,
          title,
          teams: teams.map((team) => ({ id: team.id, name: team.name })),
        }),
      );
    } catch {
      await saveFailure(
        capture.id,
        'Orbit could not open the task form. Try the message action again.',
        ['awaiting_input'],
      );
      after(async () => await deliverSlackTaskReply(capture.id));
    }
    return;
  }
  after(async () => await processSlackTaskCapture(capture.id, appUrl));
}

export async function handleSlackViewSubmission(
  value: unknown,
  appUrl: string,
): Promise<{
  readonly response_action: 'clear' | 'errors';
  readonly errors?: Record<string, string>;
}> {
  const parsed = submissionSchema.safeParse(value);
  if (!parsed.success) return { response_action: 'clear' };
  const submission = parsed.data;
  const titleValue = submission.view.state.values['title']?.['value']?.value?.trim() ?? '';
  const teamValue = submission.view.state.values['team']?.['value']?.selected_option?.value;
  if (titleValue.length === 0) {
    return { response_action: 'errors', errors: { title: 'Enter a task title.' } };
  }
  const existing = await db
    .select({
      id: schema.slackTaskCapture.id,
      status: schema.slackTaskCapture.status,
      requesterSlackUserId: schema.slackTaskCapture.requesterSlackUserId,
      teamId: schema.slackTaskCapture.teamId,
      slackTeamId: schema.slackTaskCapture.slackTeamId,
    })
    .from(schema.slackTaskCapture)
    .where(eq(schema.slackTaskCapture.id, submission.view.private_metadata))
    .limit(1);
  const capture = existing[0];
  if (
    capture === undefined ||
    capture.status !== 'awaiting_input' ||
    capture.requesterSlackUserId !== submission.user.id ||
    capture.slackTeamId !== submission.team.id
  ) {
    return { response_action: 'errors', errors: { title: 'This form is no longer active.' } };
  }
  const updated = await db
    .update(schema.slackTaskCapture)
    .set({
      title: titleValue,
      ...(teamValue === undefined ? {} : { teamId: teamValue }),
      status: 'pending',
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.slackTaskCapture.id, capture.id),
        eq(schema.slackTaskCapture.status, 'awaiting_input'),
      ),
    )
    .returning({ id: schema.slackTaskCapture.id });
  const row = updated[0];
  if (row !== undefined) {
    after(async () => await processSlackTaskCapture(row.id, appUrl));
  }
  return { response_action: 'clear' };
}

export async function handleSlackCopyUrl(value: unknown, appUrl: string): Promise<void> {
  const parsed = blockActionSchema.safeParse(value);
  if (!parsed.success) return;
  const action = parsed.data.actions.find((item) => item.action_id === 'orbit_copy_url');
  if (action?.value === undefined) return;
  const rows = await db
    .select({
      organizationId: schema.slackTaskCapture.organizationId,
      integrationId: schema.slackTaskCapture.integrationId,
      slackTeamId: schema.slackTaskCapture.slackTeamId,
      channelId: schema.slackTaskCapture.channelId,
      threadTs: schema.slackTaskCapture.threadTs,
      issueId: schema.slackTaskCapture.issueId,
      identifier: schema.issue.identifier,
      status: schema.slackTaskCapture.status,
    })
    .from(schema.slackTaskCapture)
    .leftJoin(schema.issue, eq(schema.issue.id, schema.slackTaskCapture.issueId))
    .where(
      and(
        eq(schema.slackTaskCapture.id, action.value),
        eq(schema.slackTaskCapture.slackTeamId, parsed.data.team.id),
        eq(schema.slackTaskCapture.channelId, parsed.data.channel.id),
      ),
    )
    .limit(1);
  const capture = rows[0];
  if (
    capture === undefined ||
    capture.status !== 'created' ||
    capture.issueId === null ||
    capture.identifier === null
  ) {
    return;
  }
  const context = await workspaceContext(capture.slackTeamId);
  if (context === null || context.integrationId !== capture.integrationId) return;
  const taskUrl = new URL(issueUrl(capture.identifier), appUrl).toString();
  await context.client.postEphemeral({
    channel: capture.channelId,
    user: parsed.data.user.id,
    threadTs: capture.threadTs,
    text: `Task URL: ${taskUrl}`,
  });
}

export async function processSlackTaskCapture(captureId: string, appUrl: string): Promise<void> {
  const claimed = await claimSlackTaskCapture(captureId);
  if (claimed === null) {
    await deliverSlackTaskReply(captureId);
    return;
  }
  try {
    await processClaimedSlackTaskCapture(claimed.capture, claimed.claimToken, appUrl);
  } catch (error) {
    await saveFailure(
      claimed.capture.id,
      failureMessage(error),
      ['processing'],
      claimed.claimToken,
    );
  }
  await deliverSlackTaskReply(captureId);
}

async function claimSlackTaskCapture(captureId: string): Promise<{
  readonly capture: typeof schema.slackTaskCapture.$inferSelect;
  readonly claimToken: string;
} | null> {
  const claimToken = randomUUIDv7();
  const now = new Date();
  const claimed = await db
    .update(schema.slackTaskCapture)
    .set({ status: 'processing', claimToken, claimedAt: now, updatedAt: now })
    .where(
      and(
        eq(schema.slackTaskCapture.id, captureId),
        or(
          eq(schema.slackTaskCapture.status, 'pending'),
          and(
            eq(schema.slackTaskCapture.status, 'processing'),
            lt(schema.slackTaskCapture.claimedAt, new Date(now.getTime() - 75000)),
          ),
        ),
      ),
    )
    .returning();
  const capture = claimed[0];
  return capture === undefined ? null : { capture, claimToken };
}

async function processClaimedSlackTaskCapture(
  capture: typeof schema.slackTaskCapture.$inferSelect,
  claimToken: string,
  appUrl: string,
): Promise<void> {
  const workspace = await workspaceContext(capture.slackTeamId);
  if (workspace === null || workspace.integrationId !== capture.integrationId) {
    throw new Error('The Slack workspace is not connected to Orbit.');
  }
  if (capture.requesterUserId === null) {
    throw new Error('Sign in to Orbit and link your Slack account.');
  }
  const principal = await resolvePrincipal(capture.requesterUserId, capture.organizationId);
  const teamId = await captureTeamId(capture, principal);
  const description = await captureDescription(capture, workspace.client);
  const assignment = await captureAssignment(capture, workspace, principal, teamId);
  const result = await createSlackCapturedIssue({
    principal,
    integrationId: workspace.integrationId,
    captureId: capture.id,
    claimToken,
    channelId: capture.channelId,
    channelName: capture.channelName,
    teamId,
    title: capture.title,
    description,
    appUrl,
    ...assignment,
  });
  await publish(result.actions);
}

async function captureTeamId(
  capture: typeof schema.slackTaskCapture.$inferSelect,
  principal: Awaited<ReturnType<typeof resolvePrincipal>>,
): Promise<string> {
  const teams = await listTeams(principal);
  const selected = teams.find((team) => team.id === capture.teamId);
  if (selected !== undefined) return selected.id;
  if (capture.teamId === null && teams.length === 1) {
    const first = teams[0];
    if (first !== undefined) return first.id;
  }
  throw new Error('Choose a team that you can access, then try again.');
}

async function captureDescription(
  capture: typeof schema.slackTaskCapture.$inferSelect,
  client: SlackClientInstance,
): Promise<string> {
  const messages = await client.conversationReplies(capture.channelId, capture.threadTs);
  if (!messages.some((message) => message.ts === capture.messageTs)) {
    messages.unshift({
      ts: capture.messageTs,
      userId: capture.requesterSlackUserId,
      text: capture.selectedText,
      files: [],
    });
  }
  const permalink = await client
    .messagePermalink(capture.channelId, capture.messageTs)
    .catch(() => null);
  const transcript = messages
    .map((message) => {
      const author = message.userId === null ? 'Unknown Slack user' : `<@${message.userId}>`;
      const files = message.files.map((name) => `Attachment: ${name}`).join('\n');
      const content = [message.text, files].filter((value) => value.length > 0).join('\n');
      return `${author} (${message.ts})\n${content}`;
    })
    .join('\n\n');
  if (transcript.length > 490000) {
    throw new Error('The Slack thread is too large to add to one Orbit task.');
  }
  return [
    ...(permalink === null ? [] : [`Slack source: ${permalink}`]),
    'Slack thread:',
    transcript,
  ].join('\n\n');
}

interface MentionMatch {
  readonly userId: string | null;
  readonly displayName: string;
}

async function eligibleMention(
  mentionId: string,
  workspace: SlackWorkspaceContext,
  principal: Awaited<ReturnType<typeof resolvePrincipal>>,
  teamId: string,
): Promise<MentionMatch> {
  const fallbackName = `Slack user ${mentionId}`;
  try {
    const slackUser = await workspace.client.userInfo(mentionId);
    if (slackUser === null) return { userId: null, displayName: fallbackName };
    const displayName = slackUser.displayName || fallbackName;
    const mapped = await linkSlackUserToMember(db, {
      organizationId: workspace.organizationId,
      integrationId: workspace.integrationId,
      slackUser,
    });
    if (mapped === null || !(await canAssignOnTeam(mapped.userId, principal, teamId))) {
      return { userId: null, displayName };
    }
    return { userId: mapped.userId, displayName: mapped.displayName || displayName };
  } catch {
    return { userId: null, displayName: fallbackName };
  }
}

async function captureAssignment(
  capture: typeof schema.slackTaskCapture.$inferSelect,
  workspace: SlackWorkspaceContext,
  principal: Awaited<ReturnType<typeof resolvePrincipal>>,
  teamId: string,
): Promise<{ readonly assigneeId?: string | null; readonly assigneeWarning?: string }> {
  if (capture.mentions.length === 0) return {};
  const matched: MentionMatch[] = [];
  const unmatched: string[] = [];
  for (const mentionId of capture.mentions) {
    const candidate = await eligibleMention(mentionId, workspace, principal, teamId);
    if (candidate.userId === null) unmatched.push(candidate.displayName);
    else matched.push(candidate);
  }
  const warnings: string[] = [];
  if (unmatched.length > 0) {
    warnings.push(
      `Not assigned: ${unmatched.join(', ')} could not be matched to an active Orbit teammate with access to this team.`,
    );
  }
  if (matched.length > 1) {
    const assigned = matched[0];
    if (assigned !== undefined) {
      warnings.push(
        `Orbit supports one assignee, so this task was assigned to ${assigned.displayName}.`,
      );
    }
  }
  const assigned = matched[0];
  return {
    assigneeId: assigned?.userId ?? null,
    ...(warnings.length === 0 ? {} : { assigneeWarning: warnings.join(' ') }),
  };
}

async function canAssignOnTeam(
  userId: string,
  principal: { readonly organizationId: string },
  teamId: string,
): Promise<boolean> {
  const members = await db
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.organizationId, principal.organizationId),
        eq(schema.member.userId, userId),
        eq(schema.member.isAgent, false),
      ),
    )
    .limit(1);
  const member = members[0];
  if (member === undefined) return false;
  if (member.role === 'admin') return true;
  const teamMembers = await db
    .select({ userId: schema.teamMember.userId })
    .from(schema.teamMember)
    .where(and(eq(schema.teamMember.teamId, teamId), eq(schema.teamMember.userId, userId)))
    .limit(1);
  return teamMembers[0] !== undefined;
}

async function deliverSlackTaskReply(captureId: string): Promise<void> {
  const rows = await db
    .select()
    .from(schema.slackTaskCapture)
    .where(
      and(
        eq(schema.slackTaskCapture.id, captureId),
        eq(schema.slackTaskCapture.replyStatus, 'pending'),
        sql`${schema.slackTaskCapture.replyText} <> ''`,
      ),
    )
    .limit(1);
  const capture = rows[0];
  if (capture === undefined) return;
  const context = await workspaceContext(capture.slackTeamId);
  if (context === null || context.integrationId !== capture.integrationId) return;
  try {
    await context.client.postMessage({
      channel: capture.channelId,
      threadTs: capture.threadTs,
      text: capture.replyText,
      blocks: capture.replyBlocks,
      clientMsgId: capture.id,
      unfurlLinks: false,
    });
    await db
      .update(schema.slackTaskCapture)
      .set({ replyStatus: 'sent', updatedAt: new Date() })
      .where(
        and(
          eq(schema.slackTaskCapture.id, capture.id),
          eq(schema.slackTaskCapture.replyStatus, 'pending'),
        ),
      );
  } catch (error) {
    console.error('[orbit] Slack task result reply delivery failed.', error);
  }
}

export async function deliverPendingSlackTaskCaptures(
  limit = 50,
  appUrl = process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000',
): Promise<{ readonly processed: number; readonly replied: number }> {
  const staleAt = new Date(Date.now() - 75000);
  const captures = await db
    .select({ id: schema.slackTaskCapture.id })
    .from(schema.slackTaskCapture)
    .where(
      or(
        eq(schema.slackTaskCapture.status, 'pending'),
        and(
          eq(schema.slackTaskCapture.status, 'processing'),
          lt(schema.slackTaskCapture.claimedAt, staleAt),
        ),
      ),
    )
    .limit(limit);
  let processed = 0;
  for (const capture of captures) {
    await processSlackTaskCapture(capture.id, appUrl);
    processed += 1;
  }
  const replies = await db
    .select({ id: schema.slackTaskCapture.id })
    .from(schema.slackTaskCapture)
    .where(
      and(
        eq(schema.slackTaskCapture.replyStatus, 'pending'),
        sql`${schema.slackTaskCapture.replyText} <> ''`,
      ),
    )
    .limit(limit);
  for (const reply of replies) await deliverSlackTaskReply(reply.id);
  return { processed, replied: replies.length };
}

export async function handleSlackInteraction(
  interaction: SlackInteraction,
  appUrl: string,
): Promise<Record<string, unknown> | null> {
  if (interaction.type === 'message_action') {
    await handleSlackMessageShortcut(interaction, appUrl);
    return null;
  }
  if (interaction.type === 'view_submission') {
    return await handleSlackViewSubmission(interaction, appUrl);
  }
  await handleSlackCopyUrl(interaction, appUrl);
  return null;
}
