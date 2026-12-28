import { beforeEach, describe, expect, it, mock } from 'bun:test';
import userEvent from '@testing-library/user-event';
import * as nextThemes from 'next-themes';
import { recentIssuesKey, recordRecentIssue } from '@/features/issues/recent-issues.ts';
import { WorkspaceDataProvider, workspaceFrom } from '@/features/issues/workspace-provider.tsx';
import { HotkeyProvider } from '@/lib/keyboard/index.ts';
import { buildNavigation } from '@/lib/navigation.ts';
import { render, screen, within } from '@/test/render.tsx';

const push = mock();

mock.module('next/navigation', () => ({
  useRouter: () => ({ push, replace: mock(), refresh: mock(), prefetch: mock() }),
  usePathname: () => '/inbox',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

mock.module('next-themes', () => ({
  ...nextThemes,
  useTheme: () => ({ resolvedTheme: 'dark', setTheme: mock() }),
}));

const { CommandPalette } = await import('@/components/command-palette.tsx');

const KEY = recentIssuesKey('user_1', 'org_1');
const sections = buildNavigation([{ id: 'team_1', key: 'ENG', name: 'Engineering' }]);
const workspace = {
  ...workspaceFrom(undefined, () => undefined),
  userId: 'user_1',
  organizationId: 'org_1',
};

function renderPalette() {
  render(
    <WorkspaceDataProvider value={workspace}>
      <HotkeyProvider>
        <CommandPalette
          open
          onOpenChange={mock()}
          sections={sections}
          onToggleSidebar={() => undefined}
          onShowShortcuts={() => undefined}
        />
      </HotkeyProvider>
    </WorkspaceDataProvider>,
  );
}

beforeEach(() => {
  push.mockClear();
  window.localStorage.clear();
  recordRecentIssue(KEY, { id: 'issue_1', identifier: 'ENG-1', title: 'Board drag' });
  recordRecentIssue(KEY, { id: 'issue_2', identifier: 'ENG-2', title: 'Presence expires' });
});

describe('command palette recent issues', () => {
  it('leads with the recently opened issues before anything is typed', async () => {
    renderPalette();

    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options[0]).toHaveTextContent('ENG-2Presence expires');
    expect(options[1]).toHaveTextContent('ENG-1Board drag');
  });

  it('opens the latest one on enter', async () => {
    renderPalette();
    await screen.findByTestId('palette-recent-ENG-2');
    await userEvent.setup().keyboard('{Enter}');

    expect(push).toHaveBeenCalledWith('/issue/ENG-2');
  });

  it('gives way to search as soon as something is typed', async () => {
    renderPalette();
    await userEvent.setup().type(await screen.findByPlaceholderText(/Search issues/), 't');

    expect(screen.queryByTestId('palette-recent-ENG-2')).toBeNull();
  });

  it('shows no recent group when nothing has been opened', async () => {
    window.localStorage.clear();
    renderPalette();
    await screen.findByRole('listbox');

    expect(screen.queryByText('Recent')).toBeNull();
  });
});
