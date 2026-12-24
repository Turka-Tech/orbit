import { isCompleted } from '@/features/filters/display-filter.ts';
import type { Issue, WorkflowState } from '@/lib/query/schemas.ts';

export interface SubIssueProgress {
  readonly closed: number;
  readonly total: number;
}

export function subIssueTree(
  listed: readonly Issue[],
  fetched: ReadonlyMap<string, readonly Issue[]>,
  stateById: ReadonlyMap<string, WorkflowState>,
): ReadonlyMap<string, readonly Issue[]> {
  const listedByParent = new Map<string, Issue[]>();
  for (const issue of listed) {
    if (issue.parentId === null) continue;
    const siblings = listedByParent.get(issue.parentId);
    if (siblings === undefined) listedByParent.set(issue.parentId, [issue]);
    else siblings.push(issue);
  }
  const tree = new Map<string, readonly Issue[]>();
  for (const { id } of listed) {
    if (tree.has(id)) continue;
    const children = new Map<string, Issue>();
    for (const child of [...(fetched.get(id) ?? []), ...(listedByParent.get(id) ?? [])]) {
      children.set(child.id, child);
    }
    if (children.size > 0) tree.set(id, openFirst([...children.values()], stateById));
  }
  return tree;
}

export function openFirst(
  issues: readonly Issue[],
  stateById: ReadonlyMap<string, WorkflowState>,
): readonly Issue[] {
  return [
    ...issues.filter((issue) => !isCompleted(issue, stateById)),
    ...issues.filter((issue) => isCompleted(issue, stateById)),
  ];
}

export function subIssueProgress(
  subIssues: readonly Issue[],
  stateById: ReadonlyMap<string, WorkflowState>,
): SubIssueProgress | null {
  if (subIssues.length === 0) return null;
  return {
    closed: subIssues.filter((issue) => isCompleted(issue, stateById)).length,
    total: subIssues.length,
  };
}
