# Slack message to Orbit task: developer guide

This guide explains what happens when someone turns a Slack message into an
Orbit task, how setup works, and where the flow lives in the code.

## What the user sees

In Slack, a user opens a message's menu and chooses **Create Orbit task**. Orbit
reads the selected message and its thread, chooses the Slack channel's Orbit
project, asks for a team only when the user has more than one team to choose
from, and creates the task. Orbit then replies in the original Slack thread.

The action is a Slack message shortcut. `Ctrl+K` is not part of this feature.

## The project and team are different things

The Slack channel decides the project. The user decides which Orbit team owns
the task when they have multiple accessible teams.

For example, a message in `#payments-issues` becomes part of the
`payments-issues` project. If Maya can access Web Platform and API Platform, the
task form shows both teams and starts with the first team selected. Maya can
keep that choice or pick the other team. The project is workspace-wide, so the
same channel project can contain tasks assigned to different teams.

Orbit creates the project the first time a task is saved from that channel, then
reuses it by Slack channel ID. The project name comes from the channel name at
that first capture. Renaming the Slack channel does not currently rename its
Orbit project.

## Setup, once per Orbit deployment and Slack workspace

1. Apply database migration `0046_watery_domino.sql` through the release process
   before deploying the new code. For example, set `DIRECT_URL` to the target
   database and run `bun run db:release`.
2. Configure `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`,
   and `SLACK_ENABLED=true` in the deployment environment. `NEXT_PUBLIC_APP_URL`
   must be the public HTTPS address of this Orbit deployment.
3. Create or update the Slack app from the generated manifest in Orbit's
   deployment guide. It registers the OAuth callback, the Events API URL, the
   interaction URL, the **Create Orbit task** message shortcut, and the bot
   scopes needed to read threads, look up Slack users, and reply.
4. Install or reinstall the app in the Slack workspace. Reinstallation is
   needed when Slack asks for approval of the new scopes or app settings.
5. An Orbit admin opens **Settings → Integrations → Slack → Add to Slack** and
   authorizes the Slack workspace. This connects the workspace to Orbit once.
6. In Slack, add Orbit to each channel where users should be able to capture
   tasks. New channels need this Slack step, but do not need an Orbit channel
   mapping for task capture.
7. Each person who will create tasks signs in to Orbit and joins the connected
   Orbit workspace. On first capture, Orbit matches their Slack email to their
   verified Orbit email. Orbit does not create tasks as the Slack installer.

The existing **Connect a channel** control in Orbit is still used for outbound
notifications and link previews. It is not required for creating tasks from a
channel.

## Capture flow from start to finish

1. **A user starts capture.** They open a Slack message menu and choose
   **Create Orbit task**. Slack sends Orbit the Slack workspace, channel, user,
   selected message, thread timestamp, and a short-lived trigger ID.
2. **Orbit verifies the request.** The interaction route checks Slack's request
   signature and validates the payload. It finds the Orbit integration for that
   Slack workspace.
3. **Orbit identifies the creator.** Orbit asks Slack for the user's profile and
   looks for an active human Orbit workspace member with the same verified
   email. If no account matches, Orbit saves a failed capture and replies in the
   source thread with instructions to sign in and verify the matching email.
4. **Orbit checks team access and the title.** With one accessible team and a
   usable title, Orbit can continue without asking the user anything. A title
   suggestion comes from the first line of the selected message, with mentions
   and Slack links removed. If the title is empty or the user has multiple
   accessible teams, Orbit opens a form. The first accessible team is selected
   by default when a team choice is needed.
5. **The user completes the form if shown.** The form asks for a task title and,
   when needed, a team. Closing the form cancels capture and creates no task.
6. **Orbit reads the thread.** Orbit loads the thread's messages, authors, and
   attachment names. It adds the selected message if Slack's thread response did
   not include it. Orbit also tries to add a link to the selected Slack message.
7. **Orbit determines the assignee.** Mentions in the selected message are
   checked in order. Orbit assigns the first mentioned person who maps to an
   active Orbit member with access to the selected team. Orbit currently
   supports one assignee. If there are no mentions, the creator is assigned. If
   mentions exist but none match, the task is created unassigned and the Slack
   reply explains why.
8. **Orbit saves the project and task.** In one database transaction, Orbit
   creates or reuses the channel project, creates the task in the selected team,
   and saves the task result for the Slack reply. The task starts in the team's
   initial workflow state, usually Triage. The linked Slack user is recorded as
   creator. The Slack app installer is not used as creator or assignee.
9. **Orbit replies in the original thread.** The success reply includes the task
   identifier, **View task**, and **Copy URL**. Slack does not let an app copy a
   URL directly to a user's device clipboard, so **Copy URL** privately sends
   the link to the person who clicked it. Failed creation gets a failure reply
   in the same thread.

## Examples

| Slack message and Orbit setup | What happens | Result |
| --- | --- | --- |
| Maya posts “Fix checkout timeout” in `#payments-issues`. She has one team and no one is mentioned. | Orbit infers the title and creates the task directly. | Project `payments-issues`, Maya is creator and assignee, status is the team's initial state. |
| Gourav posts “Snehal, please deploy the Orbit app” and mentions Snehal. Gourav has one team. | Orbit creates directly and checks Snehal's Slack identity and team access. | Gourav is creator. Snehal is assignee if matched and eligible. |
| Gourav mentions Alex and Snehal. Alex has no linked Orbit account, but Snehal is eligible. | Orbit skips the unmatched mention and chooses the first eligible mentioned person. | Snehal is assignee. The thread reply says Alex could not be matched. |
| Gourav mentions Snehal and Komel, and both have access to the selected team. | Orbit uses the first eligible mention because Orbit has one assignee field. | Snehal is assignee. The thread reply explains that only one assignee was selected. |
| Gourav mentions a Slack user who is not an active Orbit member. | Orbit still creates the task. | The task is unassigned, and the thread reply names the assignment problem when possible. |
| Maya can access Web Platform and API Platform. The message has a clear title. | Orbit opens a form because a team choice is needed. Web Platform is selected first. | Maya chooses the owning team and submits. The channel project is still `payments-issues`. |
| The selected message contains only a mention or text that produces no title. Maya has one team. | Orbit opens a form because the title is missing. | Maya enters a title. Orbit creates the task in her only team. |
| Gourav has not signed in to Orbit or has not verified the Slack-matching email. | Orbit cannot safely identify the task creator. | No task is created. Orbit replies in the Slack thread with the sign-in and email requirement. |
| The task saves, but Slack is temporarily unavailable when Orbit tries to reply. | The task stays created and its reply stays pending. | The scheduled notification worker retries the thread reply. It does not recreate the task. |

## Identity, permissions, and assignment rules

- Any active human member role can create tasks through Slack, including Guest,
  Contributor, Member, and Admin, if the person can access an Orbit team.
- This is a separate `slack:task:capture` permission. It does not grant portal
  `issue:create` or project management permissions.
- The creator is the Orbit account matched to the Slack user who selected the
  message. If no matching active account exists, task creation is refused.
- A mentioned Slack user must map to an active human member of the same Orbit
  workspace and have access to the selected team. Workspace admins can be
  assigned without a team membership, following Orbit's existing assignment
  rules.
- If there are multiple eligible mentions, the first eligible mention in the
  selected message wins. Unmatched mentions do not prevent assignment to a later
  eligible mention.
- If there are no mentions, Orbit's normal issue creation default assigns the
  task to its creator. If mentions exist but none are eligible, Orbit explicitly
  creates it unassigned.
- The task belongs to the selected team and the Slack channel project. The
  project itself does not receive a team or an automatic project lead.

## Reliability and failure handling

The capture row is written before task processing. Slack trigger IDs are unique
in the database, so a repeated shortcut delivery does not create a second
capture. Processing uses a claim token. Task, project mapping, and success reply
data are saved transactionally so a retry cannot create a second task after the
task commit.

The notification cron worker processes pending captures and retries pending
Slack replies. A reply failure does not roll back a saved task. This is a
best-effort retry system, not an exactly-once guarantee from Slack.

Orbit can only reply when it can still resolve the connected Slack workspace
and has usable Slack credentials. If the Slack app is disconnected, its token
needs reauthorization, or Orbit was removed from the channel, an immediate
thread reply may not be possible. Restore the Slack connection or channel
membership, then check the stored capture and worker logs.

The capture status and reply status are separate. This lets Orbit record a task
failure or save a created task even while a Slack reply is waiting to be sent.

| Capture status | Meaning |
| --- | --- |
| `pending` | Ready for background task processing. |
| `awaiting_input` | Slack is showing the title or team form. Submitting moves it to `pending`; closing the form creates no task. |
| `processing` | A worker has claimed the capture and is reading the thread or creating the task. A stale claim can be retried. |
| `created` | The task and channel project mapping committed successfully. |
| `failed` | Orbit could not create the task. The failure reply is stored for delivery. |

The reply status is `pending` until Slack confirms the thread reply, then it is
`sent`. If posting the reply fails, the task status stays `created` or `failed`
while the reply remains `pending` for another attempt.

## Code map

| Responsibility | Code |
| --- | --- |
| Verify Slack interaction signature and parse the payload | `apps/web/src/app/api/webhooks/slack/interactions/route.ts` |
| Handle shortcut, modal, assignment, thread read, reply, and retry worker | `apps/web/src/lib/integrations/slack-task-capture.ts` |
| Create channel project and Orbit task in one transaction | `packages/core/src/work/slack-task-capture.ts` |
| Slack-specific task and project permissions | `packages/core/src/work/issue-service.ts`, `packages/core/src/work/project-service.ts`, `packages/shared/src/policy/index.ts` |
| Slack API calls for thread replies, user lookup, permalink, and ephemeral URL | `packages/services/src/slack/index.ts` |
| Match a Slack user to an active Orbit account | `packages/services/src/slack/dispatch.ts` |
| Durable capture and channel project tables | `packages/db/src/schema/comms.ts` and migration `packages/db/drizzle/0046_watery_domino.sql` |
| Retry pending captures from the scheduled worker | `apps/web/src/app/api/cron/notifications/route.ts` |

Focused tests live alongside these areas under each package's `tests/` tree.
