import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useSubIssuesByParent } from '@/lib/query/use-sub-issues.ts';

const nativeFetch = globalThis.fetch;
const requests: URLSearchParams[] = [];

function child(id: string, parentId: string) {
  return {
    id,
    organizationId: 'org_1',
    teamId: 'team_1',
    number: 1,
    identifier: id,
    title: id,
    description: '',
    stateId: 'todo',
    priority: 0,
    creatorId: 'user_1',
    assigneeId: null,
    projectId: null,
    milestoneId: null,
    cycleId: null,
    parentId,
    estimate: null,
    dueDate: null,
    sortOrder: 1,
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    stateEnteredAt: '2026-01-01T00:00:00.000Z',
    syncId: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    archivedAt: null,
    labelIds: [],
  };
}

beforeEach(() => {
  requests.length = 0;
  globalThis.fetch = Object.assign(
    (url: unknown) => {
      const params = new URL(String(url), 'http://localhost').searchParams;
      requests.push(params);
      const parents = (params.get('parentIds') ?? '').split(',');
      if (parents.includes('a') && params.get('cursor') === null) {
        return Promise.resolve(Response.json({ issues: [child('a1', 'a')], nextCursor: 'next' }));
      }
      const issues = parents.includes('a') ? [child('a2', 'a')] : [child('c1', 'c')];
      return Promise.resolve(Response.json({ issues, nextCursor: null }));
    },
    { preconnect: nativeFetch.preconnect },
  );
});

afterEach(() => {
  globalThis.fetch = nativeFetch;
});

describe('useSubIssuesByParent', () => {
  it('reads every page, then asks only about parents it has not seen', async () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(({ ids }) => useSubIssuesByParent(ids), {
      wrapper,
      initialProps: { ids: ['a', 'b'] },
    });
    await waitFor(() =>
      expect(result.current.get('a')?.map((issue) => issue.id)).toEqual(['a1', 'a2']),
    );
    expect(requests).toHaveLength(2);

    rerender({ ids: ['c', 'b', 'a'] });
    await waitFor(() => expect(result.current.get('c')).toHaveLength(1));
    expect(requests).toHaveLength(3);
    expect(requests[2]?.get('parentIds')).toBe('c');
    expect(result.current.get('a')).toHaveLength(2);
  });
});
