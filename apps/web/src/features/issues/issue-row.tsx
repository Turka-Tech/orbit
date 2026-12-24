'use client';

import type { DisplayProperty } from '@orbit/shared/filters';
import { DEFAULT_DISPLAY_PROPERTIES } from '@orbit/shared/filters';
import { ChevronRight, CornerDownRight } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Checkbox } from '@/components/ui/checkbox.tsx';
import { cn } from '@/lib/cn.ts';
import { revealOnHover, tabHover } from '@/lib/interaction.ts';
import { resolveIssueActor } from '@/lib/query/issue-actors.ts';
import type { Issue, Label, Member, WorkflowState } from '@/lib/query/schemas.ts';
import { usePrefetchIssueDetail } from '@/lib/query/use-issues.ts';
import { IssueActionsMenu } from './issue-actions.tsx';
import { IssueActorDisplay } from './issue-actor.tsx';
import { IssueLink } from './issue-link.tsx';
import { MetaChip, MetaDate } from './issue-meta.tsx';
import type { SubIssueProgress } from './issue-tree.ts';
import { PriorityGlyph } from './priority-glyph.tsx';
import { ReviewerAvatars } from './reviewer-avatars.tsx';
import { StateGlyph } from './state-glyph.tsx';
import { SubIssueGlyph } from './sub-issue-glyph.tsx';

export const ROW_HEIGHT = 28;

const INDENT_PX = 22;

export interface IssueRowProps {
  readonly issue: Issue;
  readonly state: WorkflowState | undefined;
  readonly labels: readonly Label[];
  readonly assignee: Member | undefined;
  readonly reviewers?: readonly Member[];
  readonly creator?: Member | undefined;
  readonly project?: { readonly name: string; readonly color: string } | undefined;
  readonly cycle?: { readonly name: string } | undefined;
  readonly depth?: number;
  readonly progress?: SubIssueProgress | null;
  readonly expanded?: boolean;
  readonly onToggleSubIssues?: () => void;
  readonly active: boolean;
  readonly selected: boolean;
  readonly properties?: readonly DisplayProperty[];
  readonly onOpen: () => void;
  readonly onToggleSelected: () => void;
  readonly onFocus: () => void;
}

export function IssueRow({
  issue,
  state,
  labels,
  assignee,
  reviewers = [],
  creator,
  project,
  cycle,
  depth = 0,
  progress = null,
  expanded = false,
  onToggleSubIssues,
  active,
  selected,
  properties = DEFAULT_DISPLAY_PROPERTIES,
  onOpen,
  onToggleSelected,
  onFocus,
}: IssueRowProps) {
  const shows = (property: DisplayProperty) => properties.includes(property);
  const prefetch = usePrefetchIssueDetail();
  const warm = () => prefetch(issue.identifier);
  const warmUnlessDragging = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.buttons === 0) warm();
  };

  return (
    <div
      onPointerEnter={warmUnlessDragging}
      onFocusCapture={warm}
      data-testid={`issue-row-${issue.identifier}`}
      data-active={active ? 'true' : undefined}
      className={cn(
        'group flex h-7 w-full items-center gap-2 px-3 text-dense',
        'transition-colors duration-[var(--duration-instant)] ease-[var(--ease-standard)]',
        active ? 'bg-surface-2' : 'hover:bg-surface-2/70',
        selected && 'bg-accent-soft',
      )}
    >
      <span
        className="flex size-4 shrink-0 items-center justify-center"
        style={{ marginRight: depth * INDENT_PX }}
      >
        <Checkbox
          checked={selected}
          onCheckedChange={onToggleSelected}
          onFocus={onFocus}
          onPointerDown={onFocus}
          aria-label={`Select ${issue.identifier}`}
          className={cn(
            'opacity-0 transition-opacity duration-[var(--duration-instant)] ease-[var(--ease-standard)]',
            'group-hover:opacity-100 group-hover:duration-[var(--duration-fast)]',
            'focus-visible:opacity-100 group-focus-within:opacity-100',
            '[@media(hover:none)]:opacity-100',
            (active || selected) && 'opacity-100',
          )}
        />
      </span>
      {shows('priority') ? <PriorityGlyph priority={issue.priority} /> : null}
      {shows('identifier') ? (
        <span
          data-numeric
          className="w-24 shrink-0 truncate whitespace-nowrap text-2xs text-faint"
          title={issue.identifier}
        >
          {issue.identifier}
        </span>
      ) : null}
      {shows('subIssues') ? (
        <SubIssueSlot
          issue={issue}
          depth={depth}
          progress={progress}
          expanded={expanded}
          onToggle={onToggleSubIssues}
          onFocus={onFocus}
        />
      ) : null}
      {shows('status') && state !== undefined ? (
        <StateGlyph category={state.category} color={state.color} title={state.name} />
      ) : null}
      <span className="relative flex min-w-0 flex-1 items-center gap-2">
        <IssueLink
          identifier={issue.identifier}
          onPlainClick={onOpen}
          onFocus={onFocus}
          prefetch={false}
          className="min-w-0 truncate rounded-sm text-text after:absolute after:inset-0"
        >
          {issue.title}
        </IssueLink>
        {shows('subIssues') && progress !== null ? (
          <SubIssueCount identifier={issue.identifier} progress={progress} />
        ) : null}
      </span>
      {shows('labels') ? (
        <span className="hidden items-center gap-1 sm:flex">
          {labels.slice(0, 2).map((label) => (
            <span
              key={label.id}
              className="flex items-center gap-1 rounded-sm border border-border px-1 text-2xs text-muted"
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: label.color }}
                aria-hidden="true"
              />
              {label.name}
            </span>
          ))}
        </span>
      ) : null}
      <RowMeta
        issue={issue}
        creator={creator}
        project={project}
        cycle={cycle}
        properties={properties}
      />
      <ReviewerAvatars reviewers={reviewers} />
      {shows('assignee') ? (
        <IssueActorDisplay actor={resolveIssueActor(issue, 'assignee', assignee)} />
      ) : null}
      <IssueActionsMenu issue={issue} className={revealOnHover} />
    </div>
  );
}

function SubIssueSlot({
  issue,
  depth,
  progress,
  expanded,
  onToggle,
  onFocus,
}: {
  readonly issue: Issue;
  readonly depth: number;
  readonly progress: SubIssueProgress | null;
  readonly expanded: boolean;
  readonly onToggle: (() => void) | undefined;
  readonly onFocus: () => void;
}) {
  const detached = depth === 0 && issue.parentId !== null;
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {progress === null ? null : (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`Sub-issues of ${issue.identifier}`}
          onClick={onToggle}
          onFocus={onFocus}
          className={cn(
            'relative flex size-4 items-center justify-center rounded-sm text-muted after:absolute after:-inset-1.5',
            tabHover,
          )}
        >
          <ChevronRight className={cn('size-3.5', expanded && 'rotate-90')} aria-hidden="true" />
        </button>
      )}
      {progress === null && detached ? (
        <CornerDownRight className="size-3 text-faint" role="img" aria-label="Sub-issue" />
      ) : null}
    </span>
  );
}

function SubIssueCount({
  identifier,
  progress: { closed, total },
}: {
  readonly identifier: string;
  readonly progress: SubIssueProgress;
}) {
  return (
    <span
      data-testid={`sub-issue-count-${identifier}`}
      className="flex shrink-0 items-center gap-1 rounded-sm bg-surface-3 px-1 text-2xs text-muted"
    >
      <SubIssueGlyph />
      <span data-numeric aria-hidden="true">
        {closed}/{total}
      </span>
      <span className="sr-only">
        {closed} of {total} sub-issues closed
      </span>
    </span>
  );
}

interface RowMetaProps {
  readonly issue: Issue;
  readonly creator: Member | undefined;
  readonly project: { readonly name: string; readonly color: string } | undefined;
  readonly cycle: { readonly name: string } | undefined;
  readonly properties: readonly DisplayProperty[];
}

function RowMeta({ issue, creator, project, cycle, properties }: RowMetaProps) {
  const shows = (property: DisplayProperty) => properties.includes(property);
  return (
    <>
      {shows('project') && project !== undefined ? (
        <MetaChip
          label={project.name}
          color={project.color}
          title="Project"
          className="hidden md:flex"
        />
      ) : null}
      {shows('cycle') && cycle !== undefined ? (
        <MetaChip label={cycle.name} title="Sprint" className="hidden md:flex" />
      ) : null}
      {shows('milestone') && issue.milestoneId !== null ? (
        <MetaChip label="Milestone" title="On a milestone" className="hidden md:flex" />
      ) : null}
      {shows('dueDate') ? <MetaDate value={issue.dueDate} title="Due date" /> : null}
      {shows('started') ? <MetaDate value={issue.startedAt} title="Started" /> : null}
      {shows('completed') ? <MetaDate value={issue.completedAt} title="Completed" /> : null}
      {shows('created') ? <MetaDate value={issue.createdAt} title="Created" /> : null}
      {shows('updated') ? <MetaDate value={issue.updatedAt} title="Updated" /> : null}
      {shows('estimate') && issue.estimate !== null ? (
        <span data-numeric className="w-5 text-right text-2xs text-faint">
          {issue.estimate}
        </span>
      ) : null}
      {shows('creator') ? (
        <IssueActorDisplay actor={resolveIssueActor(issue, 'creator', creator)} />
      ) : null}
    </>
  );
}
