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

Slack setup has three scopes:

- **Once for an Orbit deployment:** configure the database, public URL, Slack
  app credentials, and Slack request URLs.
- **Once for each Slack workspace:** an Orbit admin authorizes the Slack app
  from Orbit.
- **Once for each Slack channel:** a Slack member adds the Orbit app to that
  channel. This is done in Slack. Orbit does not need a channel mapping for
  task capture.

### 1. Apply the database migration

The new schema is migration `0046_watery_domino.sql`. On a database with the
normal Drizzle migration ledger, apply it before deploying the new application
code:

```bash
DIRECT_URL="postgres://..." bun run db:release
DATABASE_URL="postgres://..." bun run db:check-drift
```

Use the direct database connection for `DIRECT_URL`. Do not run `db:push` on a
production database.

Older databases without a migration ledger can need catchups before release,
because Orbit cannot safely guess which migrations were already applied. In
this checkout, the local `orbit` database was missing the two Slack tables and
two existing cycle numbers did not match the historical numbering migration.
It was repaired with these catchups, then released and checked:

```bash
bun run db:catchup packages/db/catchup/slack-task-capture.sql
bun run db:catchup packages/db/catchup/cycle-numbering-catchup.sql
bun run db:release
bun run db:check-drift
```

These two catchups are only for a legacy database in this state. The Slack
catchup creates the two missing tables. The cycle catchup renumbers the two
existing cycles in their expected order. It does not merge cycles, move issues,
or delete task data. The final drift check should say that the database has
every required schema object and invariant. Do not run these catchups on a
database that already has a migration ledger. No other Slack migration is
needed.

The previous `db:push` attempt on this local database offered to truncate 42
`notification_delivery` rows while reconciling a constraint. Do not approve a
truncate prompt to install Slack. The catchup and release sequence above
preserves those rows.

### 2. Set the public Orbit address

Slack must be able to reach Orbit over HTTPS. Set both application origin
variables to the same public origin, with no path or trailing slash:

```dotenv
BETTER_AUTH_URL=https://your-orbit-host.example
NEXT_PUBLIC_APP_URL=https://your-orbit-host.example
```

For a hosted deployment, use its stable public hostname. For local testing,
follow the ngrok section below. A Slack callback or event URL using
`localhost:3000` will not work because Slack cannot reach your computer's
localhost.

### 3. Create the Slack app and copy its credentials

1. Sign in to the [Slack API app dashboard](https://api.slack.com/apps).
2. Choose **Create New App**, then **From an app manifest**. Select the Slack
   workspace you will use for development or installation.
3. In Orbit, open **Settings → Deployment setup → Slack**. Choose **Create Slack
   app from manifest** and use the generated manifest for this Orbit hostname.
   The manifest includes the task message shortcut, bot scopes, OAuth callback,
   Events API endpoint, interaction endpoint, and link unfurl domain.
4. In the Slack app dashboard, open **Basic Information → App Credentials**.
   Copy the values into Orbit's server environment:

   | Slack app field | Orbit environment variable | Purpose |
   | --- | --- | --- |
   | Client ID | `SLACK_CLIENT_ID` | Identifies the Slack app during OAuth |
   | Client Secret | `SLACK_CLIENT_SECRET` | Exchanges the OAuth authorization code |
   | Signing Secret | `SLACK_SIGNING_SECRET` | Verifies Slack webhook and interaction requests |

   Keep the Client Secret and Signing Secret private. Do not commit them or put
   them in a client-side variable. `SLACK_APP_ID` is optional and is not needed
   for a new connection.

5. Keep `SLACK_ENABLED=false` while preparing the app. After the migration,
   manifest, and credentials are in place, set `SLACK_ENABLED=true` and restart
   or redeploy Orbit. This switch enables Slack globally for the Orbit
   deployment.
6. In the Slack app dashboard, check the URLs in **OAuth & Permissions**,
   **Event Subscriptions**, and **Interactivity & Shortcuts**. They must match
   the values generated by Orbit:

   ```text
   OAuth redirect: https://your-orbit-host.example/api/integrations/slack/callback
   Events API:     https://your-orbit-host.example/api/webhooks/slack
   Interactivity:  https://your-orbit-host.example/api/webhooks/slack/interactions
   ```

   The generated manifest sets these URLs automatically. If you entered them
   manually, save each URL and retry Slack's Events API verification after
   Orbit is running with `SLACK_ENABLED=true`.
7. If the manifest or requested Slack scopes changed, reinstall the app into
   the Slack workspace when Slack asks for updated permissions. A private Slack
   app can be installed in its development workspace. Enable Slack public
   distribution only if other Slack workspaces must install the app.

### 4. Connect each Slack workspace to Orbit once

1. Sign in to Orbit as an Orbit workspace admin.
2. Open **Settings → Integrations → Slack** and select **Add to Slack**.
3. Choose the intended Slack workspace and approve the permissions. This saves
   that workspace's Slack authorization in Orbit.
4. In Slack, open a channel where people should create tasks. Open the channel
   name, choose **Agents & apps → Add apps**, and add **Orbit**. The Slack
   shortcut is only available in channels where the bot is present.
5. Repeat the Slack channel step for any other channel that needs task capture.
   A new channel does not require another Orbit setup or project mapping.
6. Each person who will create tasks signs in to Orbit and joins the connected
   Orbit workspace. Orbit matches the Slack user's email to that person's
   verified Orbit email. Connecting the app as an admin does not make the admin
   the creator of everyone else's tasks.

The Orbit **Connect a channel** control is for outbound notifications and link
previews. It is not needed for creating tasks from a Slack channel.

## Test locally with ngrok, from start to finish

This makes the local Orbit server reachable to Slack. Keep the ngrok process
running for the whole test.

1. Make sure local services are running. If Postgres, Redis, and MinIO are not
   running yet, start them from the repository root:

   ```bash
   bun run infra:up
   ```

2. Open a terminal and start ngrok on Orbit's web port:

   ```bash
   ngrok http 3000
   ```

   Copy the public `https://...ngrok...` forwarding address shown by ngrok.
   Slack needs the HTTPS address. Do not use the local `http://localhost:3000`
   address in Slack's settings.

3. In the repository `.env`, set the app origins to the exact ngrok HTTPS
   origin, without a trailing slash. Keep the ngrok terminal open:

   ```dotenv
   BETTER_AUTH_URL=https://example.ngrok-free.app
   NEXT_PUBLIC_APP_URL=https://example.ngrok-free.app
   SLACK_ENABLED=false
   SLACK_CLIENT_ID=
   SLACK_CLIENT_SECRET=
   SLACK_SIGNING_SECRET=
   ```

   Replace `example.ngrok-free.app` with the hostname ngrok actually assigned.
   Do not commit `.env`.

4. Start Orbit from another terminal at the repository root:

   ```bash
   bun run dev
   ```

   If Orbit was already running when you changed `.env`, stop and restart it so
   the server loads the new URLs.

5. Open `https://example.ngrok-free.app/settings/deployment#slack` in your
   browser. Create the Slack app from the generated manifest. The deployment
   guide now generates the callback, Events API, interaction, and unfurl URLs
   using the ngrok hostname.
6. In the Slack API dashboard, open **Basic Information → App Credentials**.
   Copy the Client ID, Client Secret, and Signing Secret into the matching
   `.env` variables. Then change `SLACK_ENABLED=true` and restart `bun run dev`.
7. Return to the Slack app dashboard. Verify the Events API request URL. Check
   that the OAuth redirect URL and Interactivity request URL still use the
   current ngrok hostname. If Slack did not verify the Events API before Orbit
   was enabled, use Slack's **Retry** or **Verify** control now.
8. In Orbit, open
   `https://example.ngrok-free.app/settings/integrations?provider=slack` and
   select **Add to Slack**. Authorize the Slack development workspace.
9. In that Slack workspace, open a test channel, choose **Agents & apps → Add
   apps**, and add Orbit. Sign in to Orbit with the same verified email as your
   Slack user, and join the Orbit workspace connected in the previous step.
10. In the Slack test channel, open a message's context menu and choose **Create
    Orbit task**. A clear title and one accessible Orbit team should create the
    task directly. A missing title or multiple available teams opens the task
    form. Mentioned users are checked for Orbit identity and team access.
11. Check the original message's thread for Orbit's result. Success includes
    **Copy URL** and **View task**. Failure also gets a thread reply with the
    failure reason. Follow the task link and check that the project uses the
    Slack channel name, the team is the selected/default team, the status is
    that team's initial workflow state, and the creator is the linked Orbit
    user.

Ngrok's temporary hostname can change when a tunnel is recreated. If it
changes, update both app origin variables, restart Orbit, and update the Slack
OAuth, Events API, and Interactivity URLs to the new hostname. A stable ngrok
domain avoids repeating those URL edits. Keep the same connected Slack
workspace unless Slack explicitly asks you to authorize again.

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
