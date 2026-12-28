import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ViewConfig } from '@/features/filters/view-config.ts';
import { defaultViewConfig } from '@/features/filters/view-config.ts';
import type { IssueViewModel } from '@/features/issues/use-issue-view-model.ts';
import type { WorkspaceData } from '@/features/issues/workspace-provider.tsx';
import * as workspaceProvider from '@/features/issues/workspace-provider.tsx';
import { restoreModulesAfterThisFile } from '../../../tests-support.ts';

await restoreModulesAfterThisFile([
  '@/features/filters/filter-bar.tsx',
  '@/features/filters/use-view-config.ts',
  '@/features/filters/view-controls.tsx',
  '@/features/issues/board.tsx',
  '@/features/issues/use-issue-view-model.ts',
  '@/features/issues/workspace-provider.tsx',
  '@/lib/query/use-issues.ts',
]);

let config: ViewConfig;
let role: WorkspaceData['role'];
const openQuickCreate = mock(
  (_teamId?: string, _stateId?: string, _projectId?: string) => undefined,
);

const emptyModel: IssueViewModel = {
  groups: [],
  states: [],
  shownCount: 0,
  total: 3,
  hiddenByFilters: 0,
  hiddenByDisplay: 0,
  filtered: false,
  facets: undefined,
};

let workspace: WorkspaceData;

mock.module('@/features/filters/filter-bar.tsx', () => ({
  FilterBar: () => <div data-testid="project-filter-bar">Filter</div>,
}));

mock.module('@/features/filters/use-view-config.ts', () => ({
  useViewConfig: () => ({ config, setConfig: mock() }),
}));

mock.module('@/features/filters/view-controls.tsx', () => ({
  useProvideViewControls: () => ({}),
}));

mock.module('@/features/issues/board.tsx', () => ({
  Board: () => null,
  boardVisibilityConfig: () => ({}),
  canDragBoard: () => false,
  useBoardVisibilityHold: () => ({ key: 'project', held: false, start: () => () => undefined }),
}));

mock.module('@/features/issues/use-issue-view-model.ts', () => ({
  useIssueViewModel: () => emptyModel,
}));

mock.module('@/features/issues/workspace-provider.tsx', () => ({
  ...workspaceProvider,
  useWorkspace: () => workspace,
}));

mock.module('@/lib/query/use-issues.ts', () => ({
  useProjectIssues: () => ({
    data: [],
    isPending: false,
    isLoadingError: false,
    refetch: async () => undefined,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: async () => undefined,
  }),
}));

const { ProjectIssues } = await import('@/features/projects/project-issues.tsx');

beforeEach(() => {
  config = defaultViewConfig('list', 'project');
  role = 'admin';
  workspace = {
    ...({} as WorkspaceData),
    ready: true,
    userId: 'user_1',
    role,
    teams: [],
    states: [],
    labels: [],
    members: [],
    projects: [],
    cycles: [],
    seedIssues: [],
    stateById: new Map(),
    labelById: new Map(),
    memberById: new Map(),
    openQuickCreate,
  };
  openQuickCreate.mockClear();
});

afterEach(cleanup);

describe('project issue creation', () => {
  it('enables New issue for Admin and opens create scoped to the project', () => {
    render(<ProjectIssues projectId="project_1" projectName="Umami" />);

    const button = screen.getByTestId('project-new-issue');
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(openQuickCreate).toHaveBeenCalledWith(undefined, undefined, 'project_1');
  });

  it('disables New issue for non-Admins', () => {
    role = 'member';
    workspace = { ...workspace, role };

    render(<ProjectIssues projectId="project_1" projectName="Umami" />);

    expect(screen.getByTestId('project-new-issue')).toBeDisabled();
  });
});
