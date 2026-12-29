'use client';

import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast.tsx';
import { apiFetch, messageOf } from './fetcher.ts';
import { ISSUE_ROOT } from './keys.ts';
import {
  type IssueDetail,
  type IssueReminder,
  issueReminderClearedSchema,
  issueReminderSavedSchema,
} from './schemas.ts';

const OPTIMISTIC_REMINDER_ID = 'optimistic';

export function patchIssueReminder(
  client: QueryClient,
  issueId: string,
  next: (current: IssueReminder | null) => IssueReminder | null,
): void {
  client.setQueriesData<IssueDetail>({ queryKey: [ISSUE_ROOT] }, (detail) =>
    detail?.issue.id === issueId ? { ...detail, reminder: next(detail.reminder ?? null) } : detail,
  );
}

function reminderPath(issueId: string): string {
  return `/api/issues/${encodeURIComponent(issueId)}/reminder`;
}

export function useIssueReminder(issueId: string, reminder: IssueReminder | null) {
  const client = useQueryClient();
  const { toast } = useToast();

  const apply = (next: IssueReminder | null) => patchIssueReminder(client, issueId, () => next);
  const restore = (error: unknown, previous: IssueReminder | null | undefined) => {
    if (previous !== undefined) apply(previous);
    toast({
      title: 'Could not change your reminder',
      description: messageOf(error),
      tone: 'danger',
    });
  };
  const optimistic = async (next: IssueReminder | null) => {
    await client.cancelQueries({ queryKey: [ISSUE_ROOT] });
    apply(next);
    return reminder;
  };

  const save = useMutation({
    mutationFn: async (remindAt: Date) =>
      await apiFetch(reminderPath(issueId), issueReminderSavedSchema, {
        method: 'PUT',
        body: { remindAt: remindAt.toISOString() },
      }),
    onMutate: async (remindAt) =>
      await optimistic({
        id: reminder?.id ?? OPTIMISTIC_REMINDER_ID,
        remindAt: remindAt.toISOString(),
      }),
    onError: (error, _remindAt, previous) => restore(error, previous),
    onSuccess: (result) => apply(result.reminder),
  });

  const clear = useMutation({
    mutationFn: async () =>
      await apiFetch(reminderPath(issueId), issueReminderClearedSchema, { method: 'DELETE' }),
    onMutate: async () => await optimistic(null),
    onError: (error, _input, previous) => restore(error, previous),
  });

  return { save, clear };
}
