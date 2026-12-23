'use client';

import { Columns3, List } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ViewLayoutMode } from '@/features/filters/view-config.ts';
import { useWorkspace } from '@/features/issues/workspace-provider.tsx';
import { teamPageTeam, viewHref, viewLayoutMode } from '@/features/views/view-href.ts';
import { resolveViewScope } from '@/features/views/view-scope.ts';
import { cn } from '@/lib/cn.ts';
import { tabHover } from '@/lib/interaction.ts';
import type { View } from '@/lib/query/schemas.ts';

export interface SavedViewTabsProps {
  readonly views: readonly View[];
  readonly teamId: string;
  readonly layout: ViewLayoutMode;
  readonly activeViewId: string | null;
}

export function SavedViewTabs({ views, teamId, layout, activeViewId }: SavedViewTabsProps) {
  const workspace = useWorkspace();
  const team = workspace.teams.find((entry) => entry.id === teamId);
  const teamViews = views.filter(
    (view) => !view.virtual && teamPageTeam(resolveViewScope(view, workspace))?.id === teamId,
  );
  if (team === undefined || teamViews.length === 0) return null;

  const page = layout === 'board' ? 'board' : 'issues';

  return (
    <nav
      aria-label="Saved views"
      data-testid="saved-view-tabs"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-border border-b px-3 py-1.5"
    >
      <ViewTab
        href={`/team/${team.key.toLowerCase()}/${page}`}
        active={activeViewId === null}
        testId="saved-view-tab-all"
      >
        All issues
      </ViewTab>
      {teamViews.map((view) => {
        const Icon = viewLayoutMode(view.layout) === 'board' ? Columns3 : List;
        return (
          <ViewTab
            key={view.id}
            href={viewHref(view, workspace)}
            active={activeViewId === view.id}
            testId={`saved-view-tab-${view.name}`}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="max-w-40 truncate" title={view.name}>
              {view.name}
            </span>
          </ViewTab>
        );
      })}
    </nav>
  );
}

interface ViewTabProps {
  readonly href: string;
  readonly active: boolean;
  readonly testId: string;
  readonly children: ReactNode;
}

function ViewTab({ href, active, testId, children }: ViewTabProps) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      data-testid={testId}
      className={cn(
        'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-2xs',
        tabHover,
        active ? 'bg-surface-2 text-text' : 'text-faint',
      )}
    >
      {children}
    </Link>
  );
}
