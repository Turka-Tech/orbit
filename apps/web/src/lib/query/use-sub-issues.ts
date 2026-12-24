'use client';

import { ISSUE_PARENT_IDS_MAX } from '@orbit/shared/validators';
import { type UseQueryResult, useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import { apiFetch } from './fetcher.ts';
import { subIssuesSearch } from './issue-search.ts';
import { queryKeys } from './keys.ts';
import { type Issue, type IssuePage, issueListSchema } from './schemas.ts';
import { flattenIssuePages, type IssuePages } from './sync.ts';
import { BOARD_SEED_STALE_MS } from './use-issues.ts';

function subIssuesQueryOptions(parentIds: readonly string[]) {
  const search = subIssuesSearch(parentIds);
  return {
    queryKey: queryKeys.allIssues(search),
    staleTime: BOARD_SEED_STALE_MS,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<IssuePages> => {
      const issues: Issue[] = [];
      let cursor: string | null = null;
      do {
        const suffix: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
        const page: IssuePage = await apiFetch(`/api/issues?${search}${suffix}`, issueListSchema, {
          signal,
        });
        issues.push(...page.issues);
        cursor = page.nextCursor;
      } while (cursor !== null);
      return { pages: [{ issues, nextCursor: null }], pageParams: [null] };
    },
  };
}

function groupByParent(
  results: readonly UseQueryResult<IssuePages>[],
): ReadonlyMap<string, readonly Issue[]> {
  const byParent = new Map<string, Issue[]>();
  for (const { data } of results) {
    if (data === undefined) continue;
    for (const issue of flattenIssuePages(data)) {
      if (issue.parentId === null) continue;
      const siblings = byParent.get(issue.parentId);
      if (siblings === undefined) byParent.set(issue.parentId, [issue]);
      else siblings.push(issue);
    }
  }
  return byParent;
}

function useAppendOnlyBatches(ids: readonly string[]): readonly (readonly string[])[] {
  const [batches, setBatches] = useState<readonly (readonly string[])[]>([]);
  const known = new Set(batches.flat());
  const fresh = [...new Set(ids)].filter((id) => !known.has(id));
  if (fresh.length > 0) {
    const added: string[][] = [];
    for (let start = 0; start < fresh.length; start += ISSUE_PARENT_IDS_MAX) {
      added.push(fresh.slice(start, start + ISSUE_PARENT_IDS_MAX));
    }
    setBatches([...batches, ...added]);
  }
  return batches;
}

export function useSubIssuesByParent(
  parentIds: readonly string[],
): ReadonlyMap<string, readonly Issue[]> {
  const batches = useAppendOnlyBatches(parentIds);
  return useQueries({ queries: batches.map(subIssuesQueryOptions), combine: groupByParent });
}
