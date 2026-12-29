# Inbox conversations

The grouped inbox gives each subject a conversation with an ordered event history.
It does not create another list entry for every review comment or failed job.

![A pull request with three updates in one inbox conversation](../assets/screenshots/notification-pull-request-conversation-dark.png)

![A document comment conversation in the light theme](../assets/screenshots/notification-document-conversation-light.png)

These screenshots use a local demo workspace, not production member data.

## What people receive

| Activity | Inbox grouping | Personal delivery |
| --- | --- | --- |
| PR comments, inline comments, reviews, review requests, merges, closes and failed checks | One conversation per repository and PR | Authorized author, reviewer or linked-issue audience, according to event and preferences |
| Issue comments, replies, mentions, creation, due dates and other edits | One issue activity conversation | Relevant assignees, reviewers, subscribers or mentioned people |
| Issue assignments, status and priority changes | Separate issue status conversation | The event's authorized audience |
| Reminders you set on an issue | That issue's activity conversation | Only the person who set the reminder |
| Document comments, replies, mentions and document changes | One document activity conversation | Relevant authors, subscribers or mentioned people who can still read the document |
| Project updates and other supported events | Their canonical subject conversation | The event's authorized audience |

Not every workspace member receives every update. Member sync matches Orbit
members to Slack users by one exact normalized email match. It enables routing,
but delivery still requires an event addressed to that person, current access
and an enabled channel preference. The event actor is normally excluded.

GitHub check notifications describe current PR-head transitions. Old-head
failures remain history without changing current status. Several failing jobs
on one commit do not create several failure notifications.

Before sending a queued CI failure to Slack or email, the worker checks that the
PR is still open, still on that commit, and still failing. Superseded failures
stay in the audit history but are not delivered. Resuming a paused queue must
not replay failure alerts for every earlier commit.

## Reading and triage

Activity, Status, Unread, Mentions and Pull requests filter on the server before
pagination. Unread badges count conversations. Read and unread actions apply to
the conversation; manual unread does not invent a mention. Snooze hides the
conversation until its scheduled wake. Dismiss keeps the history. New live
activity resurfaces a snoozed or dismissed conversation.

J/K move through conversations, U toggles read, H snoozes and Backspace dismisses.
The history retains links to the original update and its Orbit subject.
Access is checked again for list, history, mutations and provider delivery.

## Reminders

Open an issue and choose **Remind me**, or press Shift+H. Pick 20 minutes, 1 hour,
3 hours, tomorrow or next Monday at 9:00, or a custom date and time, all in the
browser's time zone. Each person has at most one reminder per issue: choosing
another time moves it, and **Remove reminder** cancels it. Reminders are private.
Nobody else sees them, and they are never posted to a shared Slack channel.

The notification worker checks for due reminders every minute, so one can arrive
up to about a minute late. It creates an inbox entry and uses the **Reminder due**
preference for push, email and Slack DM. Email and Slack DM wait for quiet hours
to end; push does not. A reminder is dropped without a notification when its
owner can no longer read the issue, and deleting the issue deletes it.

## Slack, email and browser push

Slack uses one root per integration, Slack workspace/app, destination and
conversation. Later events are compact replies in that thread, with broadcast
disabled. Personal DMs and admin-managed channel mappings are separate routes.
A PR connected to several issues does not multiply messages to the same channel.

Each Slack update includes an Orbit link and, when available, a separate GitHub
or source link. CI alerts identify the commit and up to three failed checks,
including timeout or cancellation when GitHub supplies that conclusion. The
source button opens the failed check when its URL is available. It does not
invent an error diagnosis from build logs that Orbit has not fetched.

Comment previews use readable plain text, at most two nonempty lines and about
400 escaped characters, instead of raw Markdown or HTML. Full content remains
available through the links. Untrusted comment text does not automatically
trigger Slack channel or user mentions. Roots no longer repeat a thread-guidance
footer, and replies never broadcast back to the channel.

![A local preview of the Slack root, reply and document message](../assets/screenshots/notification-slack-formatter-preview.png)

This earlier preview renders formatter blocks with sample data, not production
messages. The current layout uses shorter previews and omits the guidance
footer shown above. The Slack client's final layout can differ.

Notification email uses Resend and a verified address. Neither Slack nor email
is recorded as delivered until the provider confirms a message identity.

Browser push uses one VAPID key pair and a subscription for each registered
browser. People enable a browser and choose event types under **Settings >
Notifications > Push**. Assignments, issue creation, status moves into In
Progress or Ready for Review, due date changes, mentions, replies,
reminders and review requests are enabled by default. General comments and routine issue edits can be
turned on per event type. A provider response of 404 or 410 removes that browser
subscription.

New push deliveries are attempted after the notification write commits. The
durable delivery queue preserves retries, and the scheduled notification worker
continues to sweep retryable deliveries every minute.

| Delivery state | Meaning |
| --- | --- |
| `pending` | Waiting for an immediate attempt or a later retry |
| `processing` | Owned by a time-limited claim |
| `failed` | Definitive retryable failure, waiting for backoff |
| `delivered` | Provider confirmation recorded |
| `unavailable` | Access, mapping, preference or configuration prevents delivery |
| `ambiguous` | The send may have succeeded; automatic resend is blocked |
| `dead_letter` | Retry budget exhausted |

Do not reset an ambiguous Slack delivery to pending without checking the
destination for the original message. There is no documented Slack send
idempotency guarantee. A reconnect to another Slack team/app cannot reuse an old
destination or thread. Notification email freezes its first attempted request
and reuses its idempotency key only within the permitted retention window.

An obsolete CI alert is also marked `unavailable`, with
`github_check_failure_superseded`, without starting a provider request. Already
delivered messages are not deleted or rewritten by this check.

Historical notifications without canonical source identity can still appear as
separate conversations. In particular, older issue-comment records need a
separate parent-issue regrouping repair. Similar titles alone are not proof of
duplicate events. Such a repair must preserve read state, recipients, source
identities and delivery confirmations; do not reset or resend provider records.

## Deployment and migration

`SLACK_ENABLED=true` makes Slack available globally, not per organization.
Each organization still authorizes its own Slack connection. The following
operational switches are independent of organization entitlement:

- `NOTIFICATION_CONVERSATIONS_ENABLED=true` selects grouped web inbox reads.
  False or unset retains the legacy view while compatibility writes continue.
- `NOTIFICATION_PROVIDERS_PAUSED=true` pauses notification provider claims.
  Queued rows remain stored; GitHub reconciliation and snooze wakes continue.

Before enabling grouped reads or new provider claims:

The released main migration `0017_typical_freak` remains unchanged. Notification
migrations follow it as `0018` through `0026`. Recreate disposable preview or
development databases that used the earlier draft notification migration numbers;
do not rewrite a deployed ledger or force a baseline to hide a mismatch.

1. Take a database backup, inspect notification volumes and set bounded release
   lock/statement timeouts. Drain old webhook and provider handlers before the
   migration. Do not run old tokenless webhook handlers alongside this rollout.
   Confirm no historical `processing` webhook has a null claim token; reconcile
   orphaned work before applying the processing-claim constraint. The release
   deliberately refuses these rows instead of inventing ownership or success.
2. Apply the complete committed migration chain with `bun run db:release` using
   the target's direct database connection. Verify schema and ledger equivalence.
   `db:release` prefers `DIRECT_URL`, while backfill and verification use
   `DATABASE_URL`. Confirm both identify the same target database before running
   any release or migration command.
3. Deploy compatibility writes with grouped reads disabled and providers paused.
4. Run the bounded historical backfill and then the verifier against that target:

   ```bash
   bun run notifications:conversations-backfill --all --batch-size=100 --max-batches=1000
   bun run notifications:conversations-verify --all
   ```

   For a scoped rehearsal, replace `--all` with `--organization=<id>`. Global
   execution requires explicit `--all`; it is not the default. Rerun incomplete
   batches until all phases finish. Two unchanged empty tail sweeps are required.
   Ambiguous historical subjects remain separate rather than being guessed.
5. Require zero verifier drift and resolve uncertain historical provider sends.
   Test a comment, PR review, document reply, read/snooze action and controlled
   Slack destination before enabling grouped reads and unpausing providers.

Roll back reads by clearing `NOTIFICATION_CONVERSATIONS_ENABLED`; pause provider
claims with `NOTIFICATION_PROVIDERS_PAUSED=true`. Do not drop conversation,
source, audit or delivery data. Existing event-level APIs and MCP tools retain
their IDs during the compatibility window; conversation tools are additive.
