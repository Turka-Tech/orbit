'use client';

import { slackMemberSyncResultSchema } from '@orbit/shared/validators';
import { CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge.tsx';
import { Button } from '@/components/ui/button.tsx';
import { apiRequest, messageOf } from '@/lib/api/client.ts';
import { cn } from '@/lib/cn.ts';
import { tabHover } from '@/lib/interaction.ts';
import { GithubPanel } from './github-panel.tsx';
import { IntegrationCard } from './integration-card.tsx';
import { type IntegrationProvider, integrationProvider } from './integration-provider.ts';
import type { IntegrationSettings, SlackIntegrationSettings } from './integrations-data.ts';
import { type McpConnection, McpPanel } from './mcp-panel.tsx';
import { SlackDeliveryHealth } from './slack-delivery-health.tsx';

export interface IntegrationsPanelProps {
  readonly provider?: IntegrationProvider;
  readonly settings: IntegrationSettings;
  readonly canManage: boolean;
  readonly mcpUrl: string;
  readonly mcpConnections: readonly McpConnection[];
}

export function IntegrationsPanel({
  provider = 'github',
  settings,
  canManage,
  mcpUrl,
  mcpConnections,
}: IntegrationsPanelProps) {
  const router = useRouter();
  const activeProvider = integrationProvider(provider, canManage);
  const providers = [
    ...(canManage ? [{ id: 'github', label: 'GitHub' }] : []),
    ...(canManage ? [{ id: 'slack', label: 'Slack' }] : []),
    { id: 'mcp', label: 'MCP server' },
  ];
  const [error, setError] = useState<string | null>(null);

  async function call(
    path: string,
    method: string,
    body: Record<string, unknown>,
  ): Promise<unknown | null> {
    setError(null);
    try {
      const payload = await apiRequest<unknown>(path, { method, body });
      router.refresh();
      return payload;
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Integration providers" className="flex gap-1 border-b border-border">
        {providers.map((entry) => (
          <Link
            key={entry.id}
            href={`/settings/integrations?provider=${entry.id}`}
            aria-current={activeProvider === entry.id ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2',
              tabHover,
              activeProvider === entry.id
                ? 'border-accent text-accent'
                : 'border-transparent text-muted hover:text-text',
            )}
          >
            {entry.label}
          </Link>
        ))}
      </nav>
      {error === null ? null : (
        <p role="alert" className="text-danger text-xs">
          {error}
        </p>
      )}

      {canManage ? (
        <>
          {activeProvider === 'github' ? (
            <IntegrationCard
              title="GitHub"
              description="Install the Orbit GitHub App on every organisation you work in, then associate each repository with a project, or with the workspace when no project owns it yet."
              status={<ConnectionBadge connected={settings.github.connected} />}
            >
              <GithubPanel settings={settings.github} canManage={canManage} onError={setError} />
            </IntegrationCard>
          ) : null}
          {activeProvider === 'slack' && settings.slack === undefined ? (
            <IntegrationCard
              title="Slack"
              description="Create Orbit tasks from Slack messages and get the result in the original thread."
              status={<Badge tone="warning">Disabled on this server</Badge>}
            >
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3 sm:p-4">
                <div>
                  <h4 className="font-medium text-dense text-text">Get started in three steps</h4>
                  <p className="mt-1 text-faint text-xs">
                    The server operator prepares the app. An Orbit admin connects the Slack
                    workspace once. Then each channel is enabled from Slack.
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <SlackSetupStep
                    number="1"
                    title="Configure Slack"
                    description="Set the app credentials, scopes, and interaction URL for this server."
                  />
                  <SlackSetupStep
                    number="2"
                    title="Connect the workspace"
                    description="An Orbit admin authorizes the Slack workspace once."
                  />
                  <SlackSetupStep
                    number="3"
                    title="Add Orbit to channels"
                    description="Invite Orbit in Slack anywhere people should capture tasks."
                  />
                </div>
                <p className="text-muted text-xs">
                  No Orbit channel mapping is needed for task capture. Orbit creates a project from
                  the channel name when the first task is saved.
                </p>
              </div>
              <Button asChild variant="primary" size="sm" className="w-fit">
                <Link href="/settings/deployment#slack">Set up Slack</Link>
              </Button>
            </IntegrationCard>
          ) : null}
          {activeProvider !== 'slack' || settings.slack === undefined ? null : (
            <SlackSection
              settings={settings.slack}
              canManage={canManage}
              onCall={call}
              onError={setError}
              onSyncSuccess={() =>
                router.replace('/settings/integrations?provider=slack', { scroll: false })
              }
            />
          )}
        </>
      ) : (
        <WorkspaceIntegrationsWithheld />
      )}
      {activeProvider === 'mcp' ? <McpPanel mcpUrl={mcpUrl} connections={mcpConnections} /> : null}
    </div>
  );
}

function WorkspaceIntegrationsWithheld() {
  return (
    <section className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h3 className="font-medium text-dense text-text">Workspace integrations</h3>
      <p className="text-muted text-xs" data-testid="integrations-withheld">
        Only workspace admins can see and manage connected providers. You can manage your own MCP
        client connections here.
      </p>
    </section>
  );
}

type CallFn = (
  path: string,
  method: string,
  body: Record<string, unknown>,
) => Promise<unknown | null>;

function ConnectionBadge({ connected }: { connected: boolean }) {
  return connected ? (
    <Badge tone="success">Connected</Badge>
  ) : (
    <Badge tone="outline">Not connected</Badge>
  );
}

function SlackSetupStep({
  number,
  title,
  description,
}: {
  number: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-border bg-surface px-3 py-2.5">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-2xs font-medium text-accent">
        {number}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs font-medium text-text">{title}</span>
        <span className="text-faint text-2xs leading-relaxed">{description}</span>
      </div>
    </div>
  );
}

function ConnectLink({
  href,
  label,
  variant,
}: {
  href: string;
  label: string;
  variant: 'primary' | 'secondary';
}) {
  return (
    <Button asChild variant={variant} className="w-fit">
      <a href={href}>{label}</a>
    </Button>
  );
}

function ConnectCta({
  canManage,
  enabled,
  href,
  label,
  pendingHint,
  variant = 'primary',
}: {
  canManage: boolean;
  enabled: boolean;
  href: string;
  label: string;
  pendingHint: string;
  variant?: 'primary' | 'secondary';
}) {
  if (!canManage) return null;
  if (!enabled) {
    return (
      <p className="rounded-lg border border-border border-dashed bg-surface-2 px-3 py-2 text-faint text-2xs">
        {pendingHint}
      </p>
    );
  }
  return <ConnectLink href={href} label={label} variant={variant} />;
}

function SlackSection({
  settings,
  canManage,
  onCall,
  onError,
  onSyncSuccess,
}: {
  settings: SlackIntegrationSettings;
  canManage: boolean;
  onCall: CallFn;
  onError: (message: string | null) => void;
  onSyncSuccess: () => void;
}) {
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);

  async function syncMembers(): Promise<void> {
    setSyncing(true);
    setSyncStatus(null);
    const payload = await onCall('/api/integrations/slack', 'POST', {
      action: 'sync_members',
    });
    setSyncing(false);
    if (payload === null) return;
    const parsed = slackMemberSyncResultSchema.safeParse(payload);
    if (!parsed.success) {
      onError('Slack returned an unexpected member sync response.');
      return;
    }
    setSyncStatus(
      `Slack member sync completed: ${parsed.data.mapped} of ${parsed.data.eligible} matched.`,
    );
    onSyncSuccess();
  }

  return (
    <IntegrationCard
      title="Slack"
      description="Create tasks from Slack messages and get each result in its source thread."
      status={<ConnectionBadge connected={settings.slackHasToken} />}
    >
      {settings.slackHasToken ? (
        <div className="flex flex-col gap-2.5">
          <SlackConnectedOverview />
          <SlackDeliveryHealth settings={settings} />
          <div className="flex flex-wrap gap-2">
            <ConnectCta
              canManage={canManage}
              enabled={settings.slackConnectEnabled}
              href="/api/integrations/slack/start"
              label="Reconnect Slack"
              variant="secondary"
              pendingHint="Ask the server operator to finish configuring the Slack app before reconnecting."
            />
          </div>
          <SlackMemberSyncCard
            memberSync={settings.memberSync}
            canManage={canManage}
            syncing={syncing}
            syncStatus={syncStatus}
            onSync={syncMembers}
          />
        </div>
      ) : (
        <ConnectCta
          canManage={canManage}
          enabled={settings.slackConnectEnabled}
          href="/api/integrations/slack/start"
          label="Add to Slack"
          pendingHint="Ask the server operator to finish configuring the Slack app before connecting."
        />
      )}
      <Link href="/settings/deployment#slack" className="text-accent text-xs underline">
        Slack setup and verification
      </Link>
    </IntegrationCard>
  );
}

function SlackMemberSyncCard({
  memberSync,
  canManage,
  syncing,
  syncStatus,
  onSync,
}: {
  memberSync: SlackIntegrationSettings['memberSync'];
  canManage: boolean;
  syncing: boolean;
  syncStatus: string | null;
  onSync: () => void;
}) {
  const matched = Math.min(memberSync.mapped, memberSync.eligible);
  const percentage =
    memberSync.eligible === 0
      ? 0
      : Math.min(100, Math.round((matched / memberSync.eligible) * 100));
  const description = memberSyncDescription(memberSync.eligible, matched);

  return (
    <section className="flex flex-col gap-2.5 rounded-lg bg-surface-2 p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="font-medium text-dense text-text">Slack account matching</h4>
          <p className="mt-1 text-faint text-xs">
            Match Orbit members to Slack by their verified email address.
          </p>
        </div>
        {canManage && memberSync.ready ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={syncing}
            aria-busy={syncing}
            onClick={onSync}
          >
            {syncing ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            )}
            {syncing ? 'Syncing Slack members' : 'Sync Slack members'}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="font-medium text-dense text-text">
          {memberSync.mapped} of {memberSync.eligible} workspace members matched by email for
          notifications and task assignees.
        </span>
        <span className="text-faint text-xs">{description}</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-border"
        role="progressbar"
        aria-label="Slack member matches"
        aria-valuemin={0}
        aria-valuemax={Math.max(memberSync.eligible, 1)}
        aria-valuenow={matched}
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${percentage}%` }} />
      </div>
      {memberSync.members.length === 0 ? null : (
        <div className="flex flex-col gap-1.5">
          <h5 className="font-medium text-dense text-text">Workspace members</h5>
          <ul
            aria-label="Workspace member Slack matches"
            className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-border bg-surface"
          >
            {memberSync.members.map((member) => (
              <li
                key={member.userId}
                className="flex items-center justify-between gap-3 border-border border-b px-3 py-2 last:border-b-0"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-dense text-text">{member.name}</span>
                  <span className="truncate text-2xs text-faint">{member.email}</span>
                </span>
                <span
                  className={cn(
                    'max-w-48 shrink-0 truncate text-right text-2xs',
                    member.slackDisplayName === null ? 'text-muted' : 'text-success',
                  )}
                >
                  {slackMemberMatchLabel(member.slackDisplayName)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {memberSync.ready ? null : (
        <p className="text-muted text-xs">Reconnect Slack to enable member sync.</p>
      )}
      {syncStatus === null ? null : (
        <p role="status" className="text-success text-xs">
          {syncStatus}
        </p>
      )}
    </section>
  );
}

function memberSyncDescription(eligible: number, matched: number): string {
  if (eligible === 0) return 'No workspace members to match yet.';
  const unmatched = Math.max(eligible - matched, 0);
  if (unmatched === 0) return 'All workspace members have a Slack match.';
  return `${unmatched} need an active Slack account with the same verified email.`;
}

function slackMemberMatchLabel(displayName: string | null): string {
  if (displayName === null) return 'No Slack match';
  return displayName.trim().length === 0 ? 'Matched in Slack' : `Slack: ${displayName}`;
}

function SlackConnectedOverview() {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface-2 p-3 sm:p-4">
      <div className="flex items-start gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface text-success">
          <CheckCircle2 className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h4 className="font-medium text-dense text-text">Slack is ready for task capture</h4>
          <p className="mt-1 text-faint text-xs">
            Add Orbit to the Slack channels where people should create tasks. Channel access is
            managed in Slack.
          </p>
        </div>
      </div>
      <ol className="grid gap-2 sm:grid-cols-3">
        <SlackSetupStep
          number="1"
          title="Add Orbit in Slack"
          description="Open the channel, choose Agents & apps → Add apps, then add Orbit. Private channels need an invite too."
        />
        <SlackSetupStep
          number="2"
          title="Create from a message"
          description="Use the message menu, or reply in a thread with @Orbit create task. Orbit creates clear tasks directly and asks for a title only when it cannot infer one."
        />
        <SlackSetupStep
          number="3"
          title="Get the thread result"
          description="Orbit replies in the original thread with the task link or a clear failure message."
        />
      </ol>
    </section>
  );
}
