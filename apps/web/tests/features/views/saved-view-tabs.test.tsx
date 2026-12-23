import { describe, expect, it, mock } from 'bun:test';
import { defaultViewState } from '@orbit/shared/filters';
import { render, screen } from '@testing-library/react';
import * as workspaceProvider from '@/features/issues/workspace-provider.tsx';
import type { Team, View } from '@/lib/query/schemas.ts';
import { restoreModulesAfterThisFile } from '../../../tests-support.ts';

await restoreModulesAfterThisFile(['@/features/issues/workspace-provider.tsx']);

const teams: readonly Team[] = [
  { id: 'team_eng', name: 'Engineering', key: 'ENG', icon: 'circle', color: '#5a63c8' },
  { id: 'team_ops', name: 'Operations', key: 'OPS', icon: 'circle', color: '#5a63c8' },
];

mock.module('@/features/issues/workspace-provider.tsx', () => ({
  ...workspaceProvider,
  useWorkspace: () => ({ teams, projects: [] }),
}));

const { SavedViewTabs } = await import('@/features/views/saved-view-tabs.tsx');

function view(name: string, teamId: string | null, layout: 'list' | 'board' = 'board'): View {
  return {
    id: `view_${name}`,
    ownerId: 'user_1',
    name,
    filter: { ...defaultViewState(layout), teamId },
    layout,
    groupBy: 'state',
    shared: false,
    virtual: false,
    locked: false,
    favorite: false,
    readable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function renderTabs(views: readonly View[], activeViewId: string | null = null) {
  render(
    <SavedViewTabs views={views} teamId="team_eng" layout="board" activeViewId={activeViewId} />,
  );
}

describe('saved view tabs', () => {
  it('lists only the views saved for the team', () => {
    renderTabs([
      view('Bugs', 'team_eng'),
      view('Incidents', 'team_ops'),
      view('Everything', null),
      { ...view('Built in', 'team_eng'), virtual: true },
    ]);

    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'All issues',
      'Bugs',
    ]);
  });

  it('opens each view in the layout it was saved with', () => {
    renderTabs([view('Bugs', 'team_eng'), view('Backlog', 'team_eng', 'list')]);

    expect(screen.getByRole('link', { name: 'All issues' })).toHaveAttribute(
      'href',
      '/team/eng/board',
    );
    expect(screen.getByRole('link', { name: 'Bugs' })).toHaveAttribute(
      'href',
      '/team/eng/board?done=all&view=view_Bugs',
    );
    expect(screen.getByRole('link', { name: 'Backlog' })).toHaveAttribute(
      'href',
      '/team/eng/issues?done=all&view=view_Backlog',
    );
  });

  it('marks the open view as current', () => {
    renderTabs([view('Bugs', 'team_eng')], 'view_Bugs');

    expect(screen.getByRole('link', { name: 'Bugs' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'All issues' })).not.toHaveAttribute('aria-current');
  });

  it('stays out of the way when the team has no saved views', () => {
    renderTabs([view('Incidents', 'team_ops')]);

    expect(screen.queryByTestId('saved-view-tabs')).not.toBeInTheDocument();
  });
});
