import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/ui/toast.tsx';
import { TooltipProvider } from '@/components/ui/tooltip.tsx';
import { groupIssues } from '@/features/filters/grouping.ts';
import { HotkeyProvider } from '@/lib/keyboard/index.ts';
import type { Issue, WorkflowState } from '@/lib/query/schemas.ts';
import * as issuesQuery from '@/lib/query/use-issues.ts';
import { IssueList, SELECTION_PREFETCH_MS } from '../../../src/features/issues/issue-list.tsx';
import type { WorkspaceData } from '../../../src/features/issues/workspace-provider.tsx';
import * as workspaceProvider from '../../../src/features/issues/workspace-provider.tsx';
import { restoreModulesAfterThisFile } from '../../../tests-support.ts';

await restoreModulesAfterThisFile([
  '@/features/issues/workspace-provider.tsx',
  '@/lib/query/use-issues.ts',
]);

mock.module('next/navigation', () => ({
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
  usePathname: () => '/team/eng/issues',
}));

mock.module('@/lib/query/use-issues.ts', () => ({
  ...issuesQuery,
  useUpdateIssue: () => ({ mutate: mock(), isPending: false }),
}));

mock.module('@/features/comments/viewer-presence.tsx', () => ({
  ViewerPresence: () => null,
}));

const todo: WorkflowState = {
  id: 'state_todo',
  teamId: 'team_1',
  name: 'Todo',
  category: 'unstarted',
  color: '#5d6272',
  position: 1,
};

function issue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: 'issue_1',
    organizationId: 'org_1',
    teamId: 'team_1',
    number: 1,
    identifier: 'ENG-1',
    title: 'Domain auto join',
    description: '',
    stateId: 'state_todo',
    priority: 0,
    creatorId: 'user_1',
    assigneeId: null,
    projectId: null,
    milestoneId: null,
    cycleId: null,
    parentId: null,
    estimate: null,
    dueDate: null,
    sortOrder: 1024,
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    stateEnteredAt: '2026-01-01T00:00:00.000Z',
    syncId: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    archivedAt: null,
    labelIds: [],
    ...overrides,
  };
}

const issues = [issue(), issue({ id: 'issue_2', number: 2, identifier: 'ENG-2', sortOrder: 2048 })];

const workspace: WorkspaceData = {
  ready: true,
  userId: 'user_1',
  role: 'admin',
  teams: [{ id: 'team_1', name: 'Engineering', key: 'ENG', icon: 'circle', color: '#5a63c8' }],
  states: [todo],
  labels: [],
  members: [],
  projects: [],
  cycles: [],
  seedIssues: [],
  stateById: new Map([[todo.id, todo]]),
  labelById: new Map(),
  memberById: new Map(),
  openQuickCreate: () => undefined,
};

mock.module('../../../src/features/issues/workspace-provider.tsx', () => ({
  ...workspaceProvider,
  useWorkspace: () => workspace,
}));

function renderList(listed: Issue[] = issues, states: WorkflowState[] = [todo]) {
  const groups = groupIssues(
    listed,
    'state',
    { states, members: [], projects: [], cycles: [], labels: [] },
    { showEmptyGroups: false, ordering: 'manual' },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <HotkeyProvider>
            <IssueList states={states} groups={groups} />
          </HotkeyProvider>
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('the first issue is active on arrival', () => {
  it('selects without needing a j or k first', async () => {
    const user = userEvent.setup();
    renderList();

    await user.keyboard('x');

    expect(await screen.findByTestId('bulk-edit-bar')).toBeInTheDocument();
  });
});

describe('every listed issue is a link', () => {
  const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 900,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 600,
    });
  });

  afterAll(() => {
    if (realWidth !== undefined) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', realWidth);
    }
    if (realHeight !== undefined) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', realHeight);
    }
  });

  it('points each row at its own issue page', async () => {
    renderList();

    for (const identifier of ['ENG-1', 'ENG-2']) {
      const row = await screen.findByTestId(`issue-row-${identifier}`);
      expect(within(row).getByRole('link').getAttribute('href')).toBe(`/issue/${identifier}`);
    }
  });

  describe('sub-issues', () => {
    const child = issue({ id: 'issue_3', identifier: 'ENG-3', parentId: 'issue_1' });

    it('marks the parent with a count and folds its sub-issues away', async () => {
      const user = userEvent.setup();
      renderList([...issues, child]);

      const parent = await screen.findByTestId('issue-row-ENG-1');
      expect(within(parent).getByTestId('sub-issue-count-ENG-1')).toHaveTextContent(
        '0 of 1 sub-issues closed',
      );
      expect(screen.getByTestId('issue-row-ENG-3')).toBeInTheDocument();
      expect(screen.queryByTestId('sub-issue-count-ENG-2')).toBeNull();

      await user.click(within(parent).getByRole('button', { name: 'Sub-issues of ENG-1' }));

      expect(screen.queryByTestId('issue-row-ENG-3')).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Sub-issues of ENG-1', expanded: false }),
      ).toBeInTheDocument();
    });

    it('folds and unfolds the active row with the arrow keys', async () => {
      const user = userEvent.setup();
      renderList([...issues, child]);
      await screen.findByTestId('issue-row-ENG-3');

      await user.keyboard('{ArrowLeft}');
      expect(screen.queryByTestId('issue-row-ENG-3')).toBeNull();

      await user.keyboard('{ArrowRight}');
      expect(screen.getByTestId('issue-row-ENG-3')).toBeInTheDocument();
    });

    it('labels a sub-issue whose parent is not listed', async () => {
      renderList([child]);

      const row = await screen.findByTestId('issue-row-ENG-3');
      expect(within(row).getByRole('img', { name: 'Sub-issue' })).toBeInTheDocument();
    });

    it('leaves sub-issues outside the current filter out of select all', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              String(input).includes('parentIds=') ? { issues: [child], nextCursor: null } : {},
            ),
            { headers: { 'content-type': 'application/json' } },
          ),
        )) as typeof fetch;
      try {
        const user = userEvent.setup();
        renderList();
        const row = await screen.findByTestId('issue-row-ENG-3');

        await user.keyboard('{Control>}a{/Control}');

        expect(screen.getByRole('checkbox', { name: 'Select ENG-1' })).toBeChecked();
        expect(within(row).getByRole('checkbox')).not.toBeChecked();
      } finally {
        cleanup();
        globalThis.fetch = realFetch;
      }
    });
  });

  describe('the group header checkbox', () => {
    const done: WorkflowState = { ...todo, id: 'state_done', name: 'Done', category: 'completed' };
    const doneChild = issue({
      id: 'issue_3',
      identifier: 'ENG-3',
      parentId: 'issue_1',
      stateId: 'state_done',
    });
    const finished = issue({ id: 'issue_4', identifier: 'ENG-4', stateId: 'state_done' });
    const box = (name: string) => screen.getByRole('checkbox', { name });

    it('selects its whole group, leaves other groups alone, then clears it', async () => {
      const user = userEvent.setup();
      renderList([...issues, doneChild, finished], [todo, done]);
      await screen.findByTestId('issue-row-ENG-4');

      await user.click(box('Select ENG-4'));
      await user.click(box('Select all in Todo'));

      expect(box('Select all in Todo')).toBeChecked();
      expect(box('Select ENG-1')).toBeChecked();
      expect(box('Select ENG-2')).toBeChecked();
      expect(box('Select ENG-3')).not.toBeChecked();
      expect(box('Select ENG-4')).toBeChecked();

      await user.click(box('Select all in Todo'));

      expect(box('Select ENG-1')).not.toBeChecked();
      expect(box('Select ENG-2')).not.toBeChecked();
      expect(box('Select ENG-4')).toBeChecked();
    });

    it('is mixed when part of the group is selected and completes it on click', async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findByTestId('issue-row-ENG-1');

      await user.click(box('Select ENG-1'));
      expect(box('Select all in Todo')).toHaveAttribute('aria-checked', 'mixed');

      await user.click(box('Select all in Todo'));
      expect(box('Select all in Todo')).toBeChecked();
      expect(box('Select ENG-2')).toBeChecked();
    });
  });

  it('peeks the row whose title has focus when space is pressed', async () => {
    const user = userEvent.setup();
    renderList();

    const row = await screen.findByTestId('issue-row-ENG-2');
    within(row).getByRole('link').focus();
    await user.keyboard('[Space]');

    expect(await screen.findByTestId('issue-peek')).toHaveAttribute('aria-label', 'Peek ENG-2');
  });
});

describe('escape on the issue list', () => {
  it('closes the peek first and keeps the selection', async () => {
    const user = userEvent.setup();
    renderList();

    await user.keyboard('jx');
    expect(await screen.findByTestId('bulk-edit-bar')).toBeInTheDocument();

    await user.keyboard('[Space]');
    expect(await screen.findByTestId('issue-peek')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('issue-peek')).not.toBeInTheDocument());
    expect(screen.getByTestId('bulk-edit-bar')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('bulk-edit-bar')).not.toBeInTheDocument());
  });
});

describe('warming the issue the keyboard is sitting on', () => {
  const realFetch = globalThis.fetch;
  let asked: string[] = [];

  function detailsAsked(): string[] {
    return asked
      .filter((url) => /\/api\/issues\/ENG-\d+$/.test(url))
      .map((url) => url.split('/').at(-1) ?? '');
  }

  beforeEach(() => {
    asked = [];
    globalThis.fetch = ((input: RequestInfo | URL) => {
      asked.push(typeof input === 'string' ? input : input.toString());
      return Promise.resolve(
        new Response(JSON.stringify({}), { headers: { 'content-type': 'application/json' } }),
      );
    }) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = realFetch;
  });

  it('fetches the detail of the row selected on arrival', async () => {
    renderList();

    await waitFor(() => {
      expect(detailsAsked()).toContain('ENG-1');
    });
  });

  it('fetches the next one when the selection moves', async () => {
    const user = userEvent.setup();
    renderList();
    await waitFor(() => {
      expect(detailsAsked()).toContain('ENG-1');
    });

    await user.keyboard('j');

    await waitFor(() => {
      expect(detailsAsked()).toContain('ENG-2');
    });
  });

  it('settles fast enough to be worth doing', () => {
    expect(SELECTION_PREFETCH_MS).toBeLessThanOrEqual(150);
  });
});
