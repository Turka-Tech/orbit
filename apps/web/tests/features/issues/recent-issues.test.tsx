import { beforeEach, describe, expect, it } from 'bun:test';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  dropRecentIssues,
  forgetRecentIssues,
  RECENT_ISSUE_LIMIT,
  recentIssuesKey,
  recordRecentIssue,
  useRecentIssues,
} from '@/features/issues/recent-issues.ts';
import { WorkspaceDataProvider, workspaceFrom } from '@/features/issues/workspace-provider.tsx';

const KEY = recentIssuesKey('user_1', 'org_1');

function opened(number: number, title = `Issue ${number}`) {
  return { id: `issue_${number}`, identifier: `ENG-${number}`, title };
}

function mountRecents(userId = 'user_1', organizationId = 'org_1') {
  const workspace = { ...workspaceFrom(undefined, () => undefined), userId, organizationId };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDataProvider value={workspace}>{children}</WorkspaceDataProvider>
  );
  return renderHook(() => useRecentIssues().map((issue) => issue.identifier), { wrapper }).result;
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('recently opened issues', () => {
  it('lists the latest first and moves a reopened issue back to the top', () => {
    const recents = mountRecents();
    act(() => {
      recordRecentIssue(KEY, opened(1));
      recordRecentIssue(KEY, opened(2));
      recordRecentIssue(KEY, opened(1));
    });

    expect(recents.current).toEqual(['ENG-1', 'ENG-2']);
  });

  it('keeps one entry when an issue moves team and takes its new identifier', () => {
    const recents = mountRecents();
    act(() => {
      recordRecentIssue(KEY, opened(1));
      recordRecentIssue(KEY, { ...opened(1), identifier: 'DSGN-4' });
    });

    expect(recents.current).toEqual(['DSGN-4']);
  });

  it('drops the oldest once the list is full', () => {
    const recents = mountRecents();
    act(() => {
      for (let number = 1; number <= RECENT_ISSUE_LIMIT + 1; number += 1) {
        recordRecentIssue(KEY, opened(number));
      }
    });

    expect(recents.current).toHaveLength(RECENT_ISSUE_LIMIT);
    expect(recents.current).not.toContain('ENG-1');
  });

  it('never shows the recents of another workspace or another member', () => {
    recordRecentIssue(KEY, opened(1));

    expect(mountRecents('user_1', 'org_2').current).toEqual([]);
    expect(mountRecents('user_2', 'org_1').current).toEqual([]);
  });

  it('forgets a dropped issue, and everything on sign out', () => {
    const recents = mountRecents();
    act(() => {
      recordRecentIssue(KEY, opened(1));
      recordRecentIssue(KEY, opened(2));
      dropRecentIssues(KEY, ['ENG-1']);
    });
    expect(recents.current).toEqual(['ENG-2']);

    window.localStorage.setItem('orbit:unrelated', 'kept');
    act(() => forgetRecentIssues());

    expect(recents.current).toEqual([]);
    expect(window.localStorage.getItem('orbit:unrelated')).toBe('kept');
  });

  it('ignores junk left in storage rather than throwing', () => {
    window.localStorage.setItem(KEY, '[{"id":1},');
    expect(mountRecents().current).toEqual([]);

    window.localStorage.setItem(KEY, '[{"id":1}]');
    expect(mountRecents().current).toEqual([]);
  });
});
