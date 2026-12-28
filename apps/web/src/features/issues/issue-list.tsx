'use client';

import type { DisplayProperty } from '@orbit/shared/filters';
import { DEFAULT_DISPLAY_PROPERTIES } from '@orbit/shared/filters';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox.tsx';
import type { IssueGroup } from '@/features/filters/grouping.ts';
import { cn } from '@/lib/cn.ts';
import { revealOnHover } from '@/lib/interaction.ts';
import { HOTKEY_PRIORITY, ownsKeyboardLayer, useHotkey } from '@/lib/keyboard/index.ts';
import type { Cycle, Issue, Label, Member, Project, WorkflowState } from '@/lib/query/schemas.ts';
import { usePrefetchIssueDetail } from '@/lib/query/use-issues.ts';
import { useSubIssuesByParent } from '@/lib/query/use-sub-issues.ts';
import { BulkEditBar } from './bulk-edit-bar.tsx';
import { GroupGlyph } from './group-glyph.tsx';
import { DELETE_ISSUE_BINDING, useIssueDeletion } from './issue-deletion.tsx';
import { IssuePeek } from './issue-peek.tsx';
import { IssueRow, ROW_HEIGHT } from './issue-row.tsx';
import { type SubIssueProgress, subIssueProgress, subIssueTree } from './issue-tree.ts';
import { useWorkspace } from './workspace-provider.tsx';

export const HEADER_HEIGHT = 32;

export const SELECTION_PREFETCH_MS = 120;

const NO_PARENT_IDS: readonly string[] = [];

export interface IssueRowEntry {
  readonly kind: 'issue';
  readonly issue: Issue;
  readonly state: WorkflowState | undefined;
  readonly depth: number;
  readonly progress: SubIssueProgress | null;
  readonly expanded: boolean;
}

export type Row =
  | { readonly kind: 'header'; readonly group: IssueGroup; readonly count: number }
  | { readonly kind: 'subheader'; readonly title: string; readonly count: number }
  | IssueRowEntry;

export interface RowNesting {
  readonly tree: ReadonlyMap<string, readonly Issue[]>;
  readonly collapsed: ReadonlySet<string>;
}

export function buildRows(
  groups: readonly IssueGroup[],
  stateById: ReadonlyMap<string, WorkflowState>,
  nesting?: RowNesting,
): Row[] {
  const rows: Row[] = [];
  const topLevel = (issues: readonly Issue[]) =>
    issues.filter((issue) => issue.parentId === null || !nesting?.tree.has(issue.parentId));
  const pushIssues = (issues: readonly Issue[], depth: number) => {
    for (const issue of issues) {
      const subIssues = nesting?.tree.get(issue.id) ?? [];
      const expanded = subIssues.length > 0 && !nesting?.collapsed.has(issue.id);
      rows.push({
        kind: 'issue',
        issue,
        state: stateById.get(issue.stateId),
        depth,
        progress: subIssueProgress(subIssues, stateById),
        expanded,
      });
      if (expanded) pushIssues(subIssues, depth + 1);
    }
  };

  const showsEmptyGroups = groups.some((group) => group.issues.length === 0);
  for (const group of groups) {
    const count = topLevel(group.issues).length;
    if (count === 0 && !showsEmptyGroups) continue;
    rows.push({ kind: 'header', group, count });
    if (group.subGroups.length === 0) {
      pushIssues(topLevel(group.issues), 0);
      continue;
    }
    for (const sub of group.subGroups) {
      const issues = topLevel(sub.issues);
      if (issues.length === 0 && sub.issues.length > 0) continue;
      rows.push({ kind: 'subheader', title: sub.title, count: issues.length });
      pushIssues(issues, 0);
    }
  }
  return rows;
}

export function selectionThrough(
  current: readonly string[],
  from: string | undefined,
  to: string | undefined,
): readonly string[] {
  if (to === undefined || from === to) return current;
  if (from !== undefined && current.includes(to)) return current.filter((id) => id !== from);
  const anchored = from === undefined || current.includes(from) ? [...current] : [...current, from];
  return anchored.includes(to) ? anchored : [...anchored, to];
}

function selectableIdsByGroup(rows: readonly Row[]): ReadonlyMap<string, readonly string[]> {
  const idsByGroup = new Map<string, Set<string>>();
  let members = new Set<string>();
  let ids = new Set<string>();
  for (const row of rows) {
    if (row.kind === 'header') {
      members = new Set(row.group.issues.map((issue) => issue.id));
      ids = new Set();
      idsByGroup.set(row.group.id, ids);
    } else if (row.kind === 'issue' && members.has(row.issue.id)) {
      ids.add(row.issue.id);
    }
  }
  return new Map([...idsByGroup].map(([groupId, groupIds]) => [groupId, [...groupIds]]));
}

function toggleGroupSelection(
  current: readonly string[],
  groupIds: readonly string[],
): readonly string[] {
  const selected = new Set(current);
  if (groupIds.every((id) => selected.has(id))) {
    const group = new Set(groupIds);
    return current.filter((id) => !group.has(id));
  }
  return [...new Set([...current, ...groupIds])];
}

export interface IssueListProps {
  readonly states: readonly WorkflowState[];
  readonly groups: readonly IssueGroup[];
  readonly properties?: readonly DisplayProperty[];
  readonly hasMore?: boolean;
  readonly loadingMore?: boolean;
  readonly onLoadMore?: (() => void) | undefined;
}

export function IssueList({
  states,
  groups,
  properties = DEFAULT_DISPLAY_PROPERTIES,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: IssueListProps) {
  const router = useRouter();
  const { labelById, memberById, stateById, projects, cycles } = useWorkspace();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [peekId, setPeekId] = useState<string | null>(null);

  const listed = useMemo(() => groups.flatMap((group) => [...group.issues]), [groups]);
  const nested = properties.includes('subIssues');
  const parentIds = useMemo(
    () => (nested ? listed.map((issue) => issue.id) : NO_PARENT_IDS),
    [nested, listed],
  );
  const fetchedSubIssues = useSubIssuesByParent(parentIds);
  const tree = useMemo(
    () => subIssueTree(listed, fetchedSubIssues, stateById),
    [listed, fetchedSubIssues, stateById],
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(
    () => buildRows(groups, stateById, nested ? { tree, collapsed } : undefined),
    [groups, stateById, nested, tree, collapsed],
  );
  const issues = useMemo(
    () => [
      ...new Map(
        [...(nested ? [...tree.values()].flat() : []), ...listed].map((issue) => [issue.id, issue]),
      ).values(),
    ],
    [nested, tree, listed],
  );
  const issueIndexes = useMemo(
    () => rows.flatMap((row, index) => (row.kind === 'issue' ? [index] : [])),
    [rows],
  );
  const groupIds = useMemo(() => selectableIdsByGroup(rows), [rows]);
  const projectById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const cycleById = useMemo(() => new Map(cycles.map((cycle) => [cycle.id, cycle])), [cycles]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === 'issue' ? ROW_HEIGHT : HEADER_HEIGHT),
    overscan: 12,
  });

  const virtualItems = virtualizer.getVirtualItems();
  useEffect(() => {
    if (!hasMore || onLoadMore === undefined || loadingMore) return;
    const last = virtualItems.at(-1);
    if (last !== undefined && last.index >= rows.length - 8) onLoadMore();
  }, [hasMore, loadingMore, onLoadMore, virtualItems, rows.length]);

  const activeRow = rows[activeIndex];
  const activeIssue = activeRow?.kind === 'issue' ? activeRow.issue : undefined;

  const step = useCallback(
    (direction: 1 | -1) => {
      const position = issueIndexes.indexOf(activeIndex);
      const fallback = direction === 1 ? 0 : issueIndexes.length - 1;
      const nextPosition =
        position === -1
          ? fallback
          : Math.min(Math.max(position + direction, 0), issueIndexes.length - 1);
      const nextIndex = issueIndexes[nextPosition];
      if (nextIndex === undefined) return;
      setActiveIndex(nextIndex);
      virtualizer.scrollToIndex(nextIndex, { align: 'auto' });
      return nextIndex;
    },
    [activeIndex, issueIndexes, virtualizer],
  );

  const extend = useCallback(
    (direction: 1 | -1) => {
      const fromRow = rows[activeIndex];
      const nextIndex = step(direction);
      if (nextIndex === undefined) return;
      const toRow = rows[nextIndex];
      const reached = toRow?.kind === 'issue' ? toRow.issue.id : undefined;
      const started = fromRow?.kind === 'issue' ? fromRow.issue.id : undefined;
      setSelected((current) => selectionThrough(current, started, reached));
    },
    [activeIndex, rows, step],
  );

  useEffect(() => {
    if (activeIssue === undefined && issueIndexes[0] !== undefined) setActiveIndex(issueIndexes[0]);
  }, [activeIssue, issueIndexes]);

  const prefetchDetail = usePrefetchIssueDetail();
  const activeIdentifier = activeIssue?.identifier;
  useEffect(() => {
    if (activeIdentifier === undefined) return;
    const settle = setTimeout(() => prefetchDetail(activeIdentifier), SELECTION_PREFETCH_MS);
    return () => clearTimeout(settle);
  }, [activeIdentifier, prefetchDetail]);

  const setExpanded = useCallback((issueId: string, expanded: boolean) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (expanded) next.delete(issueId);
      else next.add(issueId);
      return next;
    });
  }, []);
  const canToggle = peekId === null && activeRow?.kind === 'issue' && activeRow.progress !== null;
  useHotkey(
    'right',
    () => {
      if (activeIssue !== undefined) setExpanded(activeIssue.id, true);
    },
    { label: 'Expand sub-issues', section: 'Issues', scope: 'issues', enabled: canToggle },
  );
  useHotkey(
    'left',
    () => {
      if (activeIssue !== undefined) setExpanded(activeIssue.id, false);
    },
    { label: 'Collapse sub-issues', section: 'Issues', scope: 'issues', enabled: canToggle },
  );

  const deletion = useIssueDeletion();
  const deletionTargets = useMemo(() => {
    if (selected.length > 0) return issues.filter((issue) => selected.includes(issue.id));
    return activeIssue === undefined ? [] : [activeIssue];
  }, [selected, issues, activeIssue]);

  useHotkey('j', () => step(1), {
    label: 'Next issue',
    section: 'Issues',
    scope: 'issues',
    aliases: ['down'],
  });
  useHotkey('k', () => step(-1), {
    label: 'Previous issue',
    section: 'Issues',
    scope: 'issues',
    aliases: ['up'],
  });
  useHotkey('shift+j', () => extend(1), {
    label: 'Extend the selection down',
    section: 'Issues',
    scope: 'issues',
    aliases: ['shift+down'],
  });
  useHotkey('shift+k', () => extend(-1), {
    label: 'Extend the selection up',
    section: 'Issues',
    scope: 'issues',
    aliases: ['shift+up'],
  });
  useHotkey(
    'mod+a',
    () => {
      const matching = new Set(listed.map((issue) => issue.id));
      const visible = rows.flatMap((row) => (row.kind === 'issue' ? [row.issue.id] : []));
      setSelected([...new Set(visible.filter((id) => matching.has(id)))]);
    },
    { label: 'Select every issue', section: 'Issues', scope: 'issues' },
  );
  useHotkey(
    'x',
    () => {
      if (activeIssue === undefined) return;
      setSelected((current) =>
        current.includes(activeIssue.id)
          ? current.filter((id) => id !== activeIssue.id)
          : [...current, activeIssue.id],
      );
    },
    { label: 'Select issue', section: 'Issues', scope: 'issues' },
  );
  useHotkey(
    'space',
    () => {
      if (activeIssue !== undefined) setPeekId(activeIssue.id);
    },
    { label: 'Peek issue', section: 'Issues', scope: 'issues' },
  );
  useHotkey(
    'enter',
    () => {
      if (activeIssue !== undefined) router.push(`/issue/${activeIssue.identifier}`);
    },
    { label: 'Open issue', section: 'Issues', scope: 'issues' },
  );
  useHotkey(
    DELETE_ISSUE_BINDING,
    (event) => {
      if (ownsKeyboardLayer(event.target)) return;
      if (deletionTargets.length === 0) return;
      deletion?.request({ issues: deletionTargets, onDeleted: () => setSelected([]) });
    },
    {
      label: 'Delete issue',
      section: 'Issues',
      scope: 'issues',
      priority: HOTKEY_PRIORITY.surface,
      enabled: peekId === null && deletion?.allowed === true && deletionTargets.length > 0,
    },
  );
  useHotkey(
    'escape',
    () => {
      if (peekId !== null) {
        setPeekId(null);
        return;
      }
      setSelected([]);
    },
    {
      label: 'Close the peek, then clear the selection',
      section: 'Issues',
      scope: 'issues',
      preventDefault: false,
    },
  );

  const peekIssue = issues.find((issue) => issue.id === peekId);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" data-testid="issue-list">
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            if (row === undefined) return null;
            return (
              <div
                key={item.key}
                data-index={item.index}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: item.size,
                  transform: `translateY(${item.start}px)`,
                }}
                className={row.kind === 'issue' ? undefined : 'z-10 bg-bg'}
              >
                <ListRow
                  row={row}
                  properties={properties}
                  active={item.index === activeIndex}
                  selected={selected}
                  groupIds={row.kind === 'header' ? (groupIds.get(row.group.id) ?? []) : []}
                  onToggleGroup={(ids) =>
                    setSelected((current) => toggleGroupSelection(current, ids))
                  }
                  labelById={labelById}
                  memberById={memberById}
                  projectById={projectById}
                  cycleById={cycleById}
                  onOpen={(identifier) => {
                    const found = issues.find((entry) => entry.identifier === identifier);
                    if (found !== undefined) setPeekId(found.id);
                  }}
                  onFocus={() => setActiveIndex(item.index)}
                  onToggleSubIssues={(id, expanded) => {
                    setActiveIndex(item.index);
                    setExpanded(id, expanded);
                  }}
                  onToggleSelected={(id) =>
                    setSelected((current) =>
                      current.includes(id)
                        ? current.filter((entry) => entry !== id)
                        : [...current, id],
                    )
                  }
                />
              </div>
            );
          })}
        </div>
        {loadingMore ? (
          <div className="px-3 py-2" aria-hidden="true">
            <div className="h-8 animate-pulse rounded-md bg-surface-2/60" />
          </div>
        ) : null}
      </div>

      {selected.length > 0 ? (
        <BulkEditBar
          states={states}
          issues={issues.filter((issue) => selected.includes(issue.id))}
          onClear={() => setSelected([])}
        />
      ) : null}

      <IssuePeek issueId={peekId} issue={peekIssue} onClose={() => setPeekId(null)} />
    </div>
  );
}

interface ListRowProps {
  readonly row: Row;
  readonly properties: readonly DisplayProperty[];
  readonly active: boolean;
  readonly selected: readonly string[];
  readonly groupIds: readonly string[];
  readonly onToggleGroup: (ids: readonly string[]) => void;
  readonly labelById: ReadonlyMap<string, Label>;
  readonly memberById: ReadonlyMap<string, Member>;
  readonly projectById: ReadonlyMap<string, Project>;
  readonly cycleById: ReadonlyMap<string, Cycle>;
  readonly onOpen: (identifier: string) => void;
  readonly onFocus: () => void;
  readonly onToggleSubIssues: (id: string, expanded: boolean) => void;
  readonly onToggleSelected: (id: string) => void;
}

interface GroupCheckboxProps {
  readonly title: string;
  readonly ids: readonly string[];
  readonly selected: readonly string[];
  readonly onToggle: () => void;
}

function GroupCheckbox({ title, ids, selected, onToggle }: GroupCheckboxProps) {
  const selectedIds = new Set(selected);
  const selectedCount = ids.filter((id) => selectedIds.has(id)).length;
  const partial = selectedCount > 0 && selectedCount < ids.length;
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {ids.length === 0 ? null : (
        <Checkbox
          checked={partial ? 'indeterminate' : selectedCount > 0}
          onCheckedChange={onToggle}
          aria-label={`Select all in ${title}`}
          className={cn(revealOnHover, selected.length > 0 && 'opacity-100')}
        />
      )}
    </span>
  );
}

function ListRow({
  row,
  properties,
  active,
  selected,
  groupIds,
  onToggleGroup,
  labelById,
  memberById,
  projectById,
  cycleById,
  onOpen,
  onFocus,
  onToggleSubIssues,
  onToggleSelected,
}: ListRowProps) {
  if (row.kind === 'subheader') {
    return (
      <div
        className="flex h-8 items-center gap-2 border-border border-b bg-surface/60 pr-3 pl-8"
        data-testid={`issue-sub-group-${row.title}`}
      >
        <h3 className="font-medium text-2xs text-muted uppercase tracking-wide">{row.title}</h3>
        <span data-numeric className="text-2xs text-faint">
          {row.count}
        </span>
      </div>
    );
  }

  if (row.kind === 'header') {
    return (
      <div
        className="group flex h-8 items-center gap-2 border-border border-b bg-surface-2/60 px-3"
        data-testid={`issue-group-${row.group.title}`}
      >
        <GroupCheckbox
          title={row.group.title}
          ids={groupIds}
          selected={selected}
          onToggle={() => onToggleGroup(groupIds)}
        />
        <GroupGlyph group={row.group} />
        <h2 className="font-medium text-dense text-text">{row.group.title}</h2>
        <span data-numeric className="text-2xs text-faint">
          {row.count}
        </span>
      </div>
    );
  }

  const issue = row.issue;
  return (
    <IssueRow
      issue={issue}
      state={row.state}
      properties={properties}
      active={active}
      selected={selected.includes(issue.id)}
      labels={issue.labelIds.flatMap((id) => {
        const label = labelById.get(id);
        return label === undefined ? [] : [label];
      })}
      assignee={issue.assigneeId === null ? undefined : memberById.get(issue.assigneeId)}
      reviewers={(issue.reviewerIds ?? []).flatMap((id) => {
        const reviewer = memberById.get(id);
        return reviewer === undefined ? [] : [reviewer];
      })}
      creator={issue.creatorId === null ? undefined : memberById.get(issue.creatorId)}
      project={issue.projectId === null ? undefined : projectById.get(issue.projectId)}
      cycle={issue.cycleId === null ? undefined : cycleById.get(issue.cycleId)}
      depth={row.depth}
      progress={row.progress}
      expanded={row.expanded}
      onToggleSubIssues={() => onToggleSubIssues(issue.id, !row.expanded)}
      onOpen={() => onOpen(issue.identifier)}
      onFocus={onFocus}
      onToggleSelected={() => onToggleSelected(issue.id)}
    />
  );
}
