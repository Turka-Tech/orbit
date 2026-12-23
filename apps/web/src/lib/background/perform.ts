import { refreshPullRequestHistory } from '@/features/pulls/github-refresh.ts';
import { backfillWorkspacePullRequests } from '@/features/settings/github-connect.ts';
import { githubAppConfig } from '@/lib/env.ts';
import type { DeferredWork } from './work.ts';

export async function performDeferredWork(work: DeferredWork): Promise<void> {
  if (work.kind === 'notification-push-delivery') {
    if (process.env['NOTIFICATION_PROVIDERS_PAUSED'] === 'true') return;
    const [{ deliverPendingPushNotifications }, { db }, { pushVapidConfiguration }] =
      await Promise.all([import('@orbit/core'), import('@orbit/db'), import('@orbit/services')]);
    if (pushVapidConfiguration() !== null) await deliverPendingPushNotifications(db, 100);
    return;
  }
  if (work.kind === 'pull-request-backfill') {
    await backfillWorkspacePullRequests({
      organizationId: work.organizationId,
      config: githubAppConfig(),
    });
    return;
  }
  await refreshPullRequestHistory({
    principal: { organizationId: work.organizationId, userId: work.userId },
    pullRequestId: work.pullRequestId,
    config: githubAppConfig(),
  });
}
