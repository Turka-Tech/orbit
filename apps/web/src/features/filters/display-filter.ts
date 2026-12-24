import type { CompletedWindow, DisplayOptions } from '@orbit/shared/filters';
import { completedSubIssueWindow } from '@orbit/shared/filters';
import type { Issue, WorkflowState } from '@/lib/query/schemas.ts';
import { COMPLETED_WINDOW_DAYS } from './view-config.ts';

const DAY_MS = 86_400_000;

export interface DisplayFilterResult {
  readonly issues: readonly Issue[];
  readonly hidden: number;
}

function completedCutoff(days: number | null, now: number): number | null {
  return days === null ? null : now - days * DAY_MS;
}

export function isCompleted(issue: Issue, states: ReadonlyMap<string, WorkflowState>): boolean {
  const category = states.get(issue.stateId)?.category;
  return category === 'completed' || category === 'canceled';
}

function completedAtMs(issue: Issue): number | null {
  const stamp = issue.completedAt ?? issue.canceledAt ?? issue.updatedAt;
  const parsed = Date.parse(stamp);
  return Number.isNaN(parsed) ? null : parsed;
}

function withinWindow(issue: Issue, window: CompletedWindow, now: number): boolean {
  if (window === 'none') return false;
  const cutoff = completedCutoff(COMPLETED_WINDOW_DAYS[window], now);
  if (cutoff === null) return true;
  const finished = completedAtMs(issue);
  return finished === null || finished >= cutoff;
}

export function applyDisplayFilters(
  issues: readonly Issue[],
  display: DisplayOptions,
  states: ReadonlyMap<string, WorkflowState>,
  now: number = Date.now(),
): DisplayFilterResult {
  const subIssueWindow = completedSubIssueWindow(display);
  const kept = issues.filter((issue) => {
    const isSubIssue = issue.parentId !== null;
    if (!display.showSubIssues && isSubIssue) return false;
    if (!isCompleted(issue, states)) return true;
    return withinWindow(issue, isSubIssue ? subIssueWindow : display.showCompleted, now);
  });
  return { issues: kept, hidden: issues.length - kept.length };
}

export function displayFiltersHideRows(display: DisplayOptions): boolean {
  return (
    !display.showSubIssues ||
    display.showCompleted !== 'all' ||
    completedSubIssueWindow(display) !== 'all'
  );
}

export function revealHiddenRows(display: DisplayOptions): DisplayOptions {
  return {
    ...display,
    showSubIssues: true,
    showCompleted: 'all',
    showCompletedSubIssues: null,
  };
}
