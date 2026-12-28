import { createSlackCapturedIssue, listTeams, resolvePrincipal } from '@orbit/core';
import { and, db, eq, inArray, lt, or, schema, sql } from '@orbit/db';
import { linkSlackUserToMember, resolveSlackContext, SlackClient } from '@orbit/services';
import { DomainError } from '@orbit/shared/errors';
import { issueUrl, randomUUIDv7 } from '@orbit/shared/utils';
import type { SlackAppMentionEvent } from '@orbit/shared/validators';
import { after } from 'next/server';
import { emojify } from 'node-emoji';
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
  trigger_id: z.string().min(1).max(256).optional(),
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
type SlackClientInstance = InstanceType<typeof SlackClient>;
const UNRECOGNIZED_SLACK_APP_MENTION_REPLY =
  'Sorry, that command wasn’t recognized. To create an Orbit task from a Slack message, reply in its thread with `@Orbit create task`, or open the message menu and choose *Create Orbit task*.';
const SLACK_ACCOUNT_LINK_FAILURE_MESSAGE =
  "I couldn't match your Slack account to a verified Orbit account. Sign in to Orbit with the same email address you use in Slack, verify it if prompted, then run '@Orbit create task' again in this thread.";

interface SlackTaskCaptureSource {
  readonly slackTeamId: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly messageTs: string;
  readonly threadTs: string;
  readonly triggerId: string;
  readonly requesterSlackUserId: string;
  readonly selectedText: string;
  readonly mentions: readonly string[];
}

interface SlackTaskFailureReply {
  readonly text: string;
  readonly blocks: Record<string, unknown>[];
}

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
  const line = slackEmojiText(text)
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

function accountLinkFailureReply(appUrl: string): SlackTaskFailureReply {
  const loginUrl = new URL('/login', appUrl).toString();
  return {
    text: `Task not created yet. ${SLACK_ACCOUNT_LINK_FAILURE_MESSAGE}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `:warning: *Task not created yet*\n${SLACK_ACCOUNT_LINK_FAILURE_MESSAGE}`,
        },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Sign in to Orbit' },
            url: loginUrl,
          },
        ],
      },
    ],
  };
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
  readonly source: SlackTaskCaptureSource;
  readonly workspace: SlackWorkspaceContext;
  readonly requesterUserId: string | null;
  readonly title: string;
  readonly teamId: string | null;
  readonly status: 'pending' | 'awaiting_input' | 'failed';
  readonly error?: string;
  readonly failureReply?: SlackTaskFailureReply;
}): Promise<{ readonly id: string; readonly inserted: boolean }> {
  const { source, workspace } = input;
  const captureId = randomUUIDv7();
  const values = {
    id: captureId,
    organizationId: workspace.organizationId,
    integrationId: workspace.integrationId,
    slackTeamId: source.slackTeamId,
    channelId: source.channelId,
    channelName: source.channelName,
    messageTs: source.messageTs,
    threadTs: source.threadTs,
    triggerId: source.triggerId,
    requesterSlackUserId: source.requesterSlackUserId,
    requesterUserId: input.requesterUserId,
    selectedText: source.selectedText,
    title: input.title,
    mentions: [...new Set(source.mentions)],
    ...(input.teamId === null ? {} : { teamId: input.teamId }),
    status: input.status,
    ...(input.error === undefined
      ? {}
      : {
          replyStatus: 'pending',
          replyText: input.failureReply?.text ?? `Task creation failed. ${input.error}`,
          replyBlocks: input.failureReply?.blocks ?? failureBlocks(input.error),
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
    .where(eq(schema.slackTaskCapture.triggerId, source.triggerId))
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
      hint: { type: 'plain_text', text: 'The Slack thread is included.' },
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
  let requesterUserId: string | null = null;
  try {
    const user = await linkedSlackUser(
      workspace.client,
      workspace.integrationId,
      workspace.organizationId,
      shortcut.user.id,
    );
    requesterUserId = user?.userId ?? null;
  } catch {
    requesterUserId = null;
  }
  const source: SlackTaskCaptureSource = {
    slackTeamId: shortcut.team.id,
    channelId: shortcut.channel.id,
    channelName: await slackChannelName(
      workspace.client,
      shortcut.channel.id,
      shortcut.channel.name,
    ),
    messageTs: shortcut.message.ts,
    threadTs: shortcut.message.thread_ts ?? shortcut.message.ts,
    triggerId: shortcut.trigger_id,
    requesterSlackUserId: shortcut.user.id,
    selectedText: shortcut.message.text,
    mentions: mentionsIn(shortcut.message.text),
  };
  await startSlackTaskCapture({
    source,
    workspace,
    requesterUserId,
    appUrl,
    formMode: 'shortcut',
  });
}

export async function handleSlackAppMention(
  input: {
    readonly eventId: string;
    readonly slackTeamId: string;
    readonly event: SlackAppMentionEvent;
  },
  appUrl: string,
): Promise<void> {
  const workspace = await workspaceContext(input.slackTeamId);
  if (workspace === null) return;
  const event = input.event;
  if (!isSlackCreateTaskCommand(event.text)) {
    await workspace.client.postMessage({
      channel: event.channel,
      threadTs: event.thread_ts ?? event.ts,
      text: UNRECOGNIZED_SLACK_APP_MENTION_REPLY,
      unfurlLinks: false,
    });
    return;
  }
  if (event.thread_ts === undefined) {
    await workspace.client.postMessage({
      channel: event.channel,
      threadTs: event.ts,
      text: 'Reply to the message thread you want Orbit to capture, then mention Orbit and say “create task”. You can also use the message menu and choose Create Orbit task.',
      unfurlLinks: false,
    });
    return;
  }

  const threadTs = event.thread_ts;
  const messages = await workspace.client.conversationReplies(event.channel, threadTs);
  const targetMessage = messages
    .filter(
      (message) =>
        message.ts < event.ts &&
        message.userId !== null &&
        message.isBot !== true &&
        !isSlackCreateTaskCommand(message.text),
    )
    .at(-1);
  if (targetMessage === undefined) {
    await workspace.client.postMessage({
      channel: event.channel,
      threadTs,
      text: 'Orbit could not find a message to turn into a task. Post the task message in this thread, then mention Orbit and say “create task”.',
      unfurlLinks: false,
    });
    return;
  }

  let requesterUserId: string | null = null;
  try {
    const user = await linkedSlackUser(
      workspace.client,
      workspace.integrationId,
      workspace.organizationId,
      event.user,
    );
    requesterUserId = user?.userId ?? null;
  } catch {
    requesterUserId = null;
  }
  const source: SlackTaskCaptureSource = {
    slackTeamId: input.slackTeamId,
    channelId: event.channel,
    channelName: await slackChannelName(workspace.client, event.channel),
    messageTs: targetMessage.ts,
    threadTs,
    triggerId: input.eventId,
    requesterSlackUserId: event.user,
    selectedText: targetMessage.text,
    mentions: mentionsIn(targetMessage.text),
  };
  await startSlackTaskCapture({
    source,
    workspace,
    requesterUserId,
    appUrl,
    formMode: 'thread',
  });
}

async function slackChannelName(
  client: SlackClientInstance,
  channelId: string,
  fallbackName?: string,
): Promise<string> {
  const channel = await client.conversation(channelId);
  if (channel.name !== 'privategroup') return channel.name;
  if (fallbackName !== undefined && fallbackName !== 'privategroup') return fallbackName;

  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
    const page = await client.listConversations({
      limit: 200,
      types: 'public_channel,private_channel',
      ...(cursor === undefined ? {} : { cursor }),
    });
    const listedChannel = page.channels.find((item) => item.id === channelId);
    if (listedChannel !== undefined && listedChannel.name !== 'privategroup') {
      return listedChannel.name;
    }
    const nextCursor = page.nextCursor;
    if (nextCursor === null || seenCursors.has(nextCursor)) break;
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return channel.name;
}

function isSlackCreateTaskCommand(text: string): boolean {
  const command = text.replace(/^(?:<@[A-Z0-9]+(?:\|[^>]+)?>\s*)+/, '').trim();
  return /^(?:please\s+)?create\s+(?:(?:an?|the)\s+)?(?:orbit\s+)?task[.!?]*$/i.test(command);
}

async function startSlackTaskCapture(input: {
  readonly source: SlackTaskCaptureSource;
  readonly workspace: SlackWorkspaceContext;
  readonly requesterUserId: string | null;
  readonly appUrl: string;
  readonly formMode: 'shortcut' | 'thread';
}): Promise<void> {
  const title = suggestedSlackTaskTitle(input.source.selectedText);
  if (input.requesterUserId === null) {
    const failureReply = accountLinkFailureReply(input.appUrl);
    await saveNewCaptureFailure(
      input.source,
      input.workspace,
      title,
      SLACK_ACCOUNT_LINK_FAILURE_MESSAGE,
      input.formMode,
      { failureReply },
    );
    return;
  }

  const principal = await resolvePrincipal(input.requesterUserId, input.workspace.organizationId);
  const teams = await listTeams(principal);
  if (teams.length === 0) {
    await saveNewCaptureFailure(
      input.source,
      input.workspace,
      title,
      'You do not have access to an Orbit team. Ask an Orbit admin to add you to a team.',
      input.formMode,
      { requesterUserId: input.requesterUserId },
    );
    return;
  }

  const needsInput = title.length === 0;
  const capture = await insertCapture({
    source: input.source,
    workspace: input.workspace,
    requesterUserId: input.requesterUserId,
    title,
    teamId: teams[0]?.id ?? null,
    status: needsInput ? 'awaiting_input' : 'pending',
  });
  if (!capture.inserted) return;
  if (needsInput) {
    try {
      if (input.formMode === 'shortcut') {
        await input.workspace.client.openView(
          input.source.triggerId,
          taskModal({
            captureId: capture.id,
            title,
            teams: teams.map((team) => ({ id: team.id, name: team.name })),
          }),
        );
      } else {
        await input.workspace.client.postMessage({
          channel: input.source.channelId,
          threadTs: input.source.threadTs,
          text: 'Orbit could not find a task title in this thread. Add one to create the task.',
          blocks: taskDetailsPromptBlocks(capture.id),
          clientMsgId: capture.id,
          unfurlLinks: false,
        });
      }
    } catch {
      await saveFailure(
        capture.id,
        'Orbit could not open the task form. Try the message action again.',
        ['awaiting_input'],
      );
      await finishCaptureReply(capture.id, input.formMode);
    }
    return;
  }
  if (input.formMode === 'shortcut') {
    after(async () => await processSlackTaskCapture(capture.id, input.appUrl));
  } else {
    await processSlackTaskCapture(capture.id, input.appUrl);
  }
}

async function saveNewCaptureFailure(
  source: SlackTaskCaptureSource,
  workspace: SlackWorkspaceContext,
  title: string,
  error: string,
  formMode: 'shortcut' | 'thread',
  options: {
    readonly requesterUserId?: string | null;
    readonly failureReply?: SlackTaskFailureReply;
  } = {},
): Promise<void> {
  const capture = await insertCapture({
    source,
    workspace,
    requesterUserId: options.requesterUserId ?? null,
    title,
    teamId: null,
    status: 'failed',
    error,
    ...(options.failureReply === undefined ? {} : { failureReply: options.failureReply }),
  });
  if (capture.inserted) await finishCaptureReply(capture.id, formMode);
}

async function finishCaptureReply(
  captureId: string,
  formMode: 'shortcut' | 'thread',
): Promise<void> {
  if (formMode === 'shortcut') {
    after(async () => await deliverSlackTaskReply(captureId));
  } else {
    await deliverSlackTaskReply(captureId);
  }
}

function taskDetailsPromptBlocks(captureId: string): Record<string, unknown>[] {
  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: 'Orbit could not find a task title in this thread. Add one to create the task.',
      },
    },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          action_id: 'orbit_capture_task_details',
          text: { type: 'plain_text', text: 'Add task title' },
          value: captureId,
        },
      ],
    },
  ];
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
  const threadMessages = await client.conversationReplies(capture.channelId, capture.threadTs);
  const message = threadMessages.find((item) => item.ts === capture.messageTs) ?? {
    ts: capture.messageTs,
    userId: capture.requesterSlackUserId,
    text: capture.selectedText,
    files: [],
  };
  const userIds = new Set<string>();
  if (message.userId !== null) userIds.add(message.userId);
  for (const mentionId of mentionsIn(message.text)) userIds.add(mentionId);
  const userNames = await slackDisplayNames(client, [...userIds]);
  const permalink = await client
    .messagePermalink(capture.channelId, capture.messageTs)
    .catch(() => null);
  const author =
    message.userId === null
      ? 'Unknown Slack user'
      : (userNames.get(message.userId) ?? 'Slack member');
  const files = message.files.map((name) => `- Attachment: ${name}`).join('\n');
  const content = [slackMessageMarkdown(message.text, userNames), files]
    .filter((value) => value.length > 0)
    .join('\n\n');
  const description = [
    ...(permalink === null ? [] : [`[Open original Slack thread](${permalink})`]),
    '### Slack message',
    `**${author}**${content.length === 0 ? '' : `\n\n${content}`}`,
  ].join('\n\n');
  if (description.length > 490000) {
    throw new Error('The selected Slack message is too large to add to one Orbit task.');
  }
  return description;
}

function slackMessageMarkdown(text: string, userNames: ReadonlyMap<string, string>): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const output: string[] = [];
  let previous: SlackMarkdownLineKind | null = null;
  let insideCodeFence = false;

  for (const sourceLine of lines) {
    const isFence = /^\s*(?:```+|~~~+)/.test(sourceLine);
    if (insideCodeFence) {
      output.push(sourceLine);
      if (isFence) insideCodeFence = false;
      previous = 'code';
      continue;
    }
    if (isFence) {
      separateMarkdownBlock(output);
      output.push(sourceLine);
      insideCodeFence = true;
      previous = 'code';
      continue;
    }
    previous = appendSlackMarkdownLine(
      output,
      previous,
      classifySlackMarkdownLine(slackInlineMarkdown(sourceLine, userNames)),
    );
  }

  while (output.at(-1) === '') output.pop();
  return output.join('\n');
}

type SlackMarkdownLineKind = 'paragraph' | 'bullet' | 'ordered' | 'code' | 'blank';

type SlackMarkdownLine =
  | { readonly kind: 'blank' }
  | { readonly kind: 'paragraph' | 'bullet' | 'ordered'; readonly content: string };

function classifySlackMarkdownLine(line: string): SlackMarkdownLine {
  if (line.trim().length === 0) return { kind: 'blank' };
  const bullet = line.match(/^(\s*)[•◦▪‣·*-]\s+(.+)$/);
  if (bullet !== null) return { kind: 'bullet', content: `${bullet[1] ?? ''}- ${bullet[2] ?? ''}` };
  const ordered = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);
  if (ordered !== null) {
    return {
      kind: 'ordered',
      content: `${ordered[1] ?? ''}${ordered[2]}. ${ordered[3] ?? ''}`,
    };
  }
  return { kind: 'paragraph', content: line };
}

function appendSlackMarkdownLine(
  output: string[],
  previous: SlackMarkdownLineKind | null,
  line: SlackMarkdownLine,
): SlackMarkdownLineKind {
  if (line.kind === 'blank') {
    separateMarkdownBlock(output);
    return 'blank';
  }
  if (line.kind === 'bullet' || line.kind === 'ordered') {
    if (previous !== line.kind) separateMarkdownBlock(output);
    output.push(line.content);
    return line.kind;
  }
  if (previous === 'bullet' || previous === 'ordered' || previous === 'code') {
    separateMarkdownBlock(output);
  } else if (previous === 'paragraph') {
    const lastIndex = output.length - 1;
    const lastLine = output[lastIndex];
    if (lastLine !== undefined) output[lastIndex] = `${lastLine}\\`;
  }
  output.push(line.content);
  return 'paragraph';
}

function separateMarkdownBlock(output: string[]): void {
  if (output.length > 0 && output.at(-1) !== '') output.push('');
}

function slackInlineMarkdown(text: string, userNames: ReadonlyMap<string, string>): string {
  const segments = text.split(/(`+[^`\n]*`+)/g);
  return segments
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      return slackEmojiText(replaceSlackMentions(segment, userNames))
        .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, (_match, url: string, label: string) => {
          return `[${escapeMarkdownLinkLabel(label)}](${url})`;
        })
        .replace(/<(https?:\/\/[^>]+)>/g, (_match, url: string) => `[${url}](${url})`)
        .replace(/<mailto:([^|>]+)\|([^>]+)>/g, (_match, url: string, label: string) => {
          return `[${escapeMarkdownLinkLabel(label)}](mailto:${url})`;
        })
        .replace(/<#([A-Z0-9]+)(?:\|([^>]+))?>/g, (_match, _channelId: string, label?: string) => {
          return `#${label ?? 'channel'}`;
        })
        .replace(/<!((?:here|channel|everyone))>/gi, (_match, audience: string) => {
          return `@${audience.toLowerCase()}`;
        })
        .replace(/<!date\^[^|>]+(?:\|([^>]+))?>/g, (_match, label?: string) => label ?? '')
        .replace(/<!subteam\^[^|>]+(?:\|([^>]+))?>/g, (_match, label?: string) => {
          return label ?? 'Slack user group';
        })
        .replace(/(?<!\*)\*(\S(?:[^*\n]*?\S)?)\*(?!\*)/g, '**$1**')
        .replace(/~(\S(?:[^~\n]*?\S)?)~/g, '~~$1~~');
    })
    .join('');
}

function slackEmojiText(text: string): string {
  return emojify(text.replace(/:the_horns:/g, ':metal:'));
}

function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

async function slackDisplayNames(
  client: SlackClientInstance,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  const entries = await Promise.all(
    userIds.map(async (userId) => {
      try {
        const user = await client.userInfo(userId);
        const displayName = user?.displayName.replace(/\s+/g, ' ').trim() || 'Slack member';
        return [userId, displayName] as const;
      } catch {
        return [userId, 'Slack member'] as const;
      }
    }),
  );
  return new Map(entries);
}

function replaceSlackMentions(text: string, userNames: ReadonlyMap<string, string>): string {
  return text.replace(/<@([A-Z0-9]+)(?:\|[^>]+)?>/g, (_mention, userId: string) => {
    return `@${userNames.get(userId) ?? 'Slack member'}`;
  });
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
  await handleSlackCaptureTaskDetails(interaction);
  return null;
}

async function handleSlackCaptureTaskDetails(value: unknown): Promise<void> {
  const parsed = blockActionSchema.safeParse(value);
  if (!parsed.success || parsed.data.trigger_id === undefined) return;
  const action = parsed.data.actions.find(
    (item) => item.action_id === 'orbit_capture_task_details',
  );
  if (action?.value === undefined) return;
  const rows = await db
    .select({
      id: schema.slackTaskCapture.id,
      organizationId: schema.slackTaskCapture.organizationId,
      integrationId: schema.slackTaskCapture.integrationId,
      slackTeamId: schema.slackTaskCapture.slackTeamId,
      requesterSlackUserId: schema.slackTaskCapture.requesterSlackUserId,
      requesterUserId: schema.slackTaskCapture.requesterUserId,
      title: schema.slackTaskCapture.title,
      status: schema.slackTaskCapture.status,
    })
    .from(schema.slackTaskCapture)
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
    capture.status !== 'awaiting_input' ||
    capture.requesterSlackUserId !== parsed.data.user.id ||
    capture.requesterUserId === null
  ) {
    return;
  }
  const workspace = await workspaceContext(capture.slackTeamId);
  if (workspace === null || workspace.integrationId !== capture.integrationId) return;
  const principal = await resolvePrincipal(capture.requesterUserId, capture.organizationId);
  const teams = await listTeams(principal);
  if (teams.length === 0) {
    await saveFailure(
      capture.id,
      'You no longer have access to an Orbit team. Ask an Orbit admin to add you to a team.',
      ['awaiting_input'],
    );
    after(async () => await deliverSlackTaskReply(capture.id));
    return;
  }
  try {
    await workspace.client.openView(
      parsed.data.trigger_id,
      taskModal({
        captureId: capture.id,
        title: capture.title,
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
}
