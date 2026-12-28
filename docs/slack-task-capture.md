# Slack message to Orbit task: developer guide

This guide explains what happens when someone turns a Slack message into an
Orbit task, how setup works, and where the flow lives in the code.

## What the user sees

In Slack, a user can open a message's menu and choose **Create Orbit task**, or
reply in an existing thread with `@Orbit create task`. The menu captures the
selected message. The mention command uses the most recent human message sent
before the command, excluding the command itself. The task description contains
only that target message and a link to its Slack thread. Orbit uses the Slack
channel's project and the creator's first accessible team by default. It asks
for a title only when it cannot infer one, then replies with the result in that
thread. Standard Slack emoji shortcodes become Unicode emoji in task titles and
descriptions.
If someone mentions Orbit with unrecognized text, Orbit replies in that thread
with the supported task-creation command and message-menu action.

The message menu is a Slack message shortcut. The mention command uses Slack's
`app_mention` event. `Ctrl+K` is not part of this feature.

## The project and team are different things

The Slack channel decides the project. Orbit uses the first team the creator
can access as the task's team by default.

For example, a message in `#payments-issues` becomes part of the
`payments-issues` project. If Maya can access Web Platform and API Platform, the
Orbit creates a clear-title task in Web Platform without showing a form. If the
title is missing, the form lists both teams and starts with Web Platform
selected. The project is workspace-wide, so the same channel project can
contain tasks assigned to different teams.

Orbit creates the project the first time a task is saved from that channel, then
reuses it by Slack channel ID. The project name comes from the channel name at
that first capture. Renaming the Slack channel does not currently rename its
Orbit project.

## Setup overview

| Work | Where | How often |
| --- | --- | --- |
| Apply the database migration and configure Orbit's public URL and Slack credentials | Database and Orbit deployment environment | Once per Orbit deployment, then for each release that changes schema or configuration |
| Add the Slack callback and request URLs and install the Slack app | Slack app dashboard and Orbit | Slack app settings once per Orbit hostname; authorize once per Orbit workspace |
| Add Orbit to a Slack channel | Slack channel | Once per channel |
| Sign in and join the connected Orbit workspace | Orbit | Each person who will create tasks |

Keep the two Orbit settings pages distinct:

- **Settings → Deployment setup → Slack** is deployment configuration. It
  displays the required environment variables and generates the exact Slack
  URLs and app manifest from `NEXT_PUBLIC_APP_URL`. If the Integrations card
  says Slack is disabled on this server, use its **Set up Slack** link to get
  here. This page is for the Orbit deployment operator.
- **Settings → Integrations → Slack** is workspace configuration. An Orbit
  workspace admin uses **Add to Slack** here to connect one Slack workspace to
  that Orbit workspace.

Slack task capture does not need channel setup in Orbit. Add Orbit to the Slack
channel where people will create tasks. For private channels, invite Orbit from
Slack before using task capture there.

## Orbit deployment configuration

### Database migration

Slack task capture adds migration `0046_watery_domino.sql`. Apply it to the
target database before deploying code that uses the new tables. From the
repository root, securely configure `DIRECT_URL` with a direct connection to
the target database and `DATABASE_URL` with the same target. For example, keep
them in the uncommitted repository `.env` file or load them using your
deployment secret manager. Then run:

```bash
bun run db:release
bun run db:check-drift
```

The first command applies pending migrations and verifies the schema. The
second confirms the application and database schemas match. Do not use
`db:push` on production. Do not paste real database URLs directly into a shell
command that will be saved in shell history.

This checkout's local `orbit` database had no migration ledger. I repaired it
with the repository catchups and then ran the release. That work is already
complete locally. The exact one-time commands were:

```bash
bun run db:catchup packages/db/catchup/slack-task-capture.sql
bun run db:catchup packages/db/catchup/cycle-numbering-catchup.sql
bun run db:release
bun run db:check-drift
```

Do not run these catchups on another database just because it is missing a
ledger. They were used for this local database after the release guard reported
missing Slack tables and two cycle numbers that failed the legacy baseline
check. The Slack catchup creates the missing tables. The cycle catchup
renumbers those cycles in the historical order. It does not merge cycles, move
issues, or delete task data. For another database, follow the exact repair
message from `db:release` and the applicable instructions in
`docs/database-releases.md`.

### Environment values

Slack needs one public Orbit origin and three Slack app values. Set both URL
variables to the same origin, with HTTPS, no path, and no trailing slash.

| Variable | Local test | Production |
| --- | --- | --- |
| `BETTER_AUTH_URL` | `https://<current-ngrok-host>` | `https://<production-orbit-host>` |
| `NEXT_PUBLIC_APP_URL` | Same current ngrok origin | Same production origin |
| `SLACK_CLIENT_ID` | Slack app's Client ID | Same Slack app's Client ID |
| `SLACK_CLIENT_SECRET` | Slack app's Client Secret | Store as a deployment secret |
| `SLACK_SIGNING_SECRET` | Slack app's Signing Secret | Store as a deployment secret |
| `SLACK_ENABLED` | `false` while preparing, then `true` | `false` for dark deployment, then `true` to launch |

For local development, put these values in the repository root `.env` file.
Do not commit `.env`. The `.env` file is loaded when Orbit starts, so restart
`bun run dev` after changing it. `NEXT_PUBLIC_APP_URL` is also compiled into
the client build, so a production URL change requires rebuilding and
redeploying.

Example local configuration after starting ngrok and creating the Slack app:

```dotenv
BETTER_AUTH_URL=https://<current-ngrok-host>
NEXT_PUBLIC_APP_URL=https://<current-ngrok-host>
SLACK_CLIENT_ID=<client-id-from-slack>
SLACK_CLIENT_SECRET=<client-secret-from-slack>
SLACK_SIGNING_SECRET=<signing-secret-from-slack>
SLACK_ENABLED=true
```

Replace every placeholder before using the block. Do not copy angle brackets
into the actual values. For production, put the values into the production
Worker environment as described in [Cloudflare Workers deployment](cloudflare-workers.md).
Keep `SLACK_ENABLED=false` until the migration, environment, and Slack app
settings are ready. Setting it to `true` enables Slack globally for every
current and future Orbit organization. It does not connect any workspace by
itself.

`SLACK_APP_ID` is an optional fallback for older Slack connections. New
connections save the app ID returned through OAuth. Do not configure
`SLACK_BOT_TOKEN` or `SLACK_APP_TOKEN`; this integration uses OAuth.

## Slack app configuration in app.slack.com

Use the Slack app dashboard at [api.slack.com/apps](https://api.slack.com/apps).
Use an app dedicated to Orbit. Before editing an existing app, confirm it is
the Orbit app. If its name or description belongs to another bot or workflow,
do not change its URLs. Create a separate Orbit app instead. Slack has one
Events API request URL and one Interactivity request URL per app, so replacing
those URLs can stop the other bot from receiving its requests.

If you need to create an app, first set the correct local or production origin
in Orbit. Then open Orbit's **Settings → Deployment setup → Slack** page and
choose **Create Slack app from manifest**. Slack opens the new app flow with
Orbit's generated manifest. Choose the Slack development workspace and create
the app. The manifest fills in the shortcut, scopes, OAuth callback, Events API
URL, Interactivity URL, and unfurl domain. For an existing app, use the
generated values in the sections below to check and update its settings only
if that app is dedicated to Orbit.

### Get the three credential values

1. Open your app and select **Basic information** in its left menu.
2. Under **App credentials**, copy **Client ID**, **Client Secret**, and
   **Signing Secret** into the matching Orbit environment variables above.
3. If a secret is masked, use **Show**. Keep Client Secret and Signing Secret
   private. Do not click **Regenerate** during setup.
4. Do not confuse **App ID** with **Client ID**. The **Verification token** and
   **App-Level Tokens** are not used by this integration.

### Get the exact URLs from Orbit

Before changing Slack URL fields, open Orbit's **Settings → Deployment setup →
Slack** page. It shows the generated full values. Copy them from Orbit rather
than typing or guessing the hostname.

For local ngrok testing, if ngrok shows `https://abc123.ngrok-free.app`, Orbit
should show these exact URLs:

```text
OAuth redirect URL: https://abc123.ngrok-free.app/api/integrations/slack/callback
Events API URL:     https://abc123.ngrok-free.app/api/webhooks/slack
Interaction URL:    https://abc123.ngrok-free.app/api/webhooks/slack/interactions
```

`abc123.ngrok-free.app` is only an example. Replace it with the exact HTTPS
hostname ngrok assigned to you. For production, use the production Orbit
hostname in all three URLs, such as `https://orbit.example.com`.

### Enter each URL in its matching Slack setting

1. In the Slack app's left menu, open **OAuth & Permissions**. Under **Redirect
   URLs**, choose **Add New Redirect URL** if needed. Add only the URL ending in
   `/api/integrations/slack/callback`, then choose **Save URLs**.
2. Open **Event Subscriptions**. Turn on **Enable Events**. Put only the URL
   ending in `/api/webhooks/slack` into **Request URL**. Save it. Slack should
   verify the address while Orbit is reachable and `SLACK_ENABLED=true`. Under
   **Subscribe to bot events**, confirm `app_mention` and `link_shared` are
   present. The generated manifest normally adds both.
3. Open **Interactivity & Shortcuts**. Turn on **Enable Interactivity**. Put
   only the URL ending in `/api/webhooks/slack/interactions` into **Request
   URL**, then save it. Under **Shortcuts**, confirm the **Create Orbit task**
   message shortcut is present. The generated manifest normally adds it.

Do not put the Events API or interaction URL under **Redirect URLs**. If the
app was created or updated from the current Orbit manifest, these fields may
already be filled. Check the complete values and do not add duplicate redirect
URLs.

The generated manifest also sets the bot scopes and link unfurl hostname. Use
the HTTP Events API. Socket Mode, slash commands, a verification token, and
app-level tokens are not part of this integration. If Slack asks to approve
updated scopes, reinstall the app when prompted. Public distribution is only
needed when Slack workspaces other than the app's development workspace must
connect.

If you configure the app manually instead of using Orbit's manifest, set these
Bot Token Scopes under **OAuth & Permissions → Scopes**:

```text
commands
app_mentions:read
channels:read
channels:history
groups:read
groups:history
chat:write
links:read
links:write
im:write
users:read
users:read.email
```

Use one Slack app for local testing and a separate Slack app for production if
you need both environments to work at the same time. OAuth can list multiple
redirect URLs, but the Events API and Interactivity settings each point to one
request URL. Reusing one Slack app means switching those two URLs between
ngrok and production.

## Connect a Slack workspace and channel

1. In Orbit, sign in as an admin of the Orbit workspace to connect.
2. Open **Settings → Integrations → Slack** and choose **Add to Slack**.
3. Select the intended Slack workspace and approve access. This OAuth flow
   stores the connection for this Orbit workspace. Use this Orbit button to
   install the app; do not install directly from Slack's **Install App** page.
4. In Slack, open a channel where people should capture tasks. Open its name,
   choose **Agents & apps → Add apps**, and add **Orbit**.
5. Repeat the channel invite in each channel where capture is needed. New
   Slack channels do not need an Orbit project mapping or another OAuth
   connection.
6. Each task creator must sign in to Orbit, join this Orbit workspace, and
   have the same verified email in Slack and Orbit. The Slack installer is not
   recorded as the creator of everyone else's tasks.

## Local end-to-end test with ngrok

Keep the ngrok tunnel running while testing. Slack cannot reach
`http://localhost:3000` directly.

1. Start local infrastructure if it is not already running:

   ```bash
   bun run infra:up
   ```

2. Start a tunnel to the Orbit web server port:

   ```bash
   ngrok http 3000
   ```

   Copy the public HTTPS forwarding address from ngrok. For example,
   `https://abc123.ngrok-free.app`.
3. In the repository root `.env`, set `BETTER_AUTH_URL` and
   `NEXT_PUBLIC_APP_URL` to that same ngrok origin. Start with
   `SLACK_ENABLED=false`. Save the file.
4. Start Orbit from the repository root:

   ```bash
   bun run dev
   ```

   If it was already running, stop and restart it to load the ngrok URL.
5. Open `https://<current-ngrok-host>/settings/deployment#slack`. Use Orbit's
   **Create Slack app from manifest** link if you are making a new app. If you
   already made the app, use the displayed URLs to check its settings.
6. In Slack **Basic information → App credentials**, copy Client ID, Client
   Secret, and Signing Secret into `.env`. Set `SLACK_ENABLED=true`, then
   restart `bun run dev`.
7. In Slack **OAuth & Permissions**, add the generated callback URL if missing.
   In **Event Subscriptions**, set and verify the generated Events API URL. In
   **Interactivity & Shortcuts**, set the generated interaction URL. Confirm
   **Create Orbit task** is listed as a message shortcut and the bot is
   subscribed to `app_mention` and `link_shared`.
8. In Orbit, open
   `https://<current-ngrok-host>/settings/integrations?provider=slack` and
   choose **Add to Slack**. Authorize the Slack development workspace.
9. In a Slack test channel, choose **Agents & apps → Add apps** and add Orbit.
   Make sure your Slack email matches your verified Orbit email and you have
   joined the Orbit workspace.
10. Open a test message's context menu and choose **Create Orbit task**. Then
    reply to a message in a test thread with `@Orbit create task`. A clear title
    should create directly in the creator's first accessible team. A missing
    title should show an **Add task title** button in the thread.
11. Check the reply in the original message's thread. A success reply has
    **Copy URL** and **View task**. A failure should also produce a thread
    reply. Open the task and check its channel-named project, team, initial
   status, creator, assignee, selected-message formatting, and source link.

When a temporary ngrok hostname changes, update both Orbit URL variables,
restart Orbit, and update all three Slack URLs. Recheck the Events API
verification. A stable ngrok domain avoids these URL changes.

## Production rollout and smoke test

Use the production Orbit HTTPS hostname, not an ngrok hostname. Before
deploying the Slack-capable code:

1. Run repository verification against the local test database. On a clean
   checkout, start test services and create the isolated test databases once
   first. Node.js 26 and Bun are required for the full verification command:

   ```bash
   bun run infra:up
   bun run db:test-setup
   bun run verify
   ```

2. Set production `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` to the stable
   production origin. Store `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, and
   `SLACK_SIGNING_SECRET` in the production Worker environment. Keep
   `SLACK_ENABLED=false` for the first dark deployment. Follow the
   [Cloudflare Workers deployment](cloudflare-workers.md) guide for variables
   and secrets.
3. From a machine that can connect to the production database, securely set
   `DIRECT_URL` and `DATABASE_URL` to that production database. Then apply the
   migration and check drift:

   ```bash
   bun run db:release
   bun run db:check-drift
   ```

   Do not put the real connection string into a command line or commit it.
4. Build and deploy the app using the production process in
   [Cloudflare Workers deployment](cloudflare-workers.md). For a local Worker
   build, set `CLOUDFLARE_ENV=production` and run `bun run build:workers` from
   `apps/web`. The build does not apply database migrations. The release above
   must finish first. Workers Builds runs its configured build and deploy
   commands.
5. Open the production Orbit **Settings → Deployment setup → Slack** page and
   check that the generated URLs use the production hostname. Set the matching
   Slack app URLs using the prior section.
6. Set `SLACK_ENABLED=true` in the production Worker environment and redeploy.
   This is a global enable for all Orbit workspaces.
7. Confirm Slack shows the Events API URL as verified. In a test Orbit
   workspace, use **Settings → Integrations → Slack → Add to Slack**, authorize
   a test Slack workspace, and add Orbit to a controlled channel.
8. Create one test task from a Slack message. Confirm the task is in Orbit,
   Slack receives the result in the original thread, and **View task** opens
   the production task.

For the first manual Cloudflare deployment, use the secrets-file process in
the Cloudflare guide. For later deployments, use that guide's normal deploy
flow or the repository's Workers Builds pipeline. Keep production secrets out
of Git and shell history.

## Capture flow from start to finish

1. **A user starts capture.** They either choose **Create Orbit task** from a
   message menu or reply in an existing thread with `@Orbit create task`. The
   shortcut includes a short-lived trigger ID. The mention event includes the
   Slack workspace, channel, user, message timestamp, and thread timestamp.
2. **Orbit verifies the request.** The interaction or Events API route checks
   Slack's request signature and validates the payload. It finds the Orbit
   integration for that Slack workspace.
3. **Orbit identifies the creator.** Orbit asks Slack for the user's profile and
   looks for an active human Orbit workspace member with the same verified
   email. If no account matches, Orbit saves a failed capture and replies in the
   source thread with instructions to sign in and verify the matching email.
4. **Orbit checks team access and the title.** With at least one accessible
   team and a usable title, Orbit creates the task directly using the first accessible
   team. A title suggestion comes from the selected message, with mentions and
   Slack links removed. If the title is empty, Orbit replies in the thread with an
   **Add task title** button. Clicking it opens the form. The first accessible
   team is selected by default, and other accessible teams are available when
   there is more than one.
5. **The user completes the form if shown.** The form asks for a task title and,
   when needed, a team. Closing the form cancels capture and creates no task.
6. **Orbit reads the target message.** The message-menu action uses its selected
   message. The thread command uses the most recent human message sent before
   the command. Orbit adds only that message and its attachments to the task
   description, then adds a link to the Slack thread for the rest of the
   conversation.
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
| Maya can access Web Platform and API Platform. The message has a clear title. | Orbit creates the task directly in her first team, Web Platform. | Maya is the creator and default assignee. The channel project is `payments-issues`. |
| In a thread, Gourav posts “Add sorting to the issue list,” then replies `@Orbit create task`. | Orbit uses “Add sorting to the issue list” as the target message. | The description contains that message and a link to the thread, not the full thread transcript. |
| The selected message contains only a mention or text that produces no title. Maya has one team. | Orbit replies that it could not find a title and shows **Add task title**. | Maya enters a title. Orbit creates the task in her only team. |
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
| `awaiting_input` | Slack is showing a title form. Submitting moves it to `pending`; closing the form creates no task. |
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
