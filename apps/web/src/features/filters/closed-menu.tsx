'use client';

import type { CompletedWindow, DisplayOptions } from '@orbit/shared/filters';
import { completedSubIssueWindow } from '@orbit/shared/filters';
import { CircleCheck, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx';
import { Switch } from '@/components/ui/switch.tsx';
import { cn } from '@/lib/cn.ts';
import { tabHover } from '@/lib/interaction.ts';

export interface ClosedMenuProps {
  readonly display: DisplayOptions;
  readonly onChange: (next: DisplayOptions) => void;
}

export function ClosedMenu({ display, onChange }: ClosedMenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const subIssueWindow = completedSubIssueWindow(display);
  const issuesShown = display.showCompleted !== 'none';
  const subIssuesShown = display.showSubIssues && subIssueWindow !== 'none';

  const setWindows = (issues: CompletedWindow, subIssues: CompletedWindow) =>
    onChange({
      ...display,
      showCompleted: issues,
      showCompletedSubIssues: subIssues === issues ? null : subIssues,
    });

  const active = issuesShown || subIssuesShown;

  const changeOpen = (next: boolean) => {
    if (next && !active) setWindows('all', 'none');
    setOpen(next);
  };

  const turnOff = () => {
    setWindows('none', 'none');
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <span
        data-testid="closed-chip"
        data-active={active}
        className={cn(
          'flex h-7 items-center rounded-md border',
          active ? 'border-accent/40 bg-accent-soft' : 'border-transparent',
        )}
      >
        <PopoverTrigger asChild>
          <button
            ref={trigger}
            type="button"
            data-testid="closed-menu-trigger"
            aria-label={active ? 'Closed issues shown' : 'Show closed issues'}
            className={cn(
              'flex h-full items-center gap-1.5 px-2.5 font-medium text-xs',
              tabHover,
              active ? 'rounded-l-md text-accent' : 'rounded-md text-muted hover:bg-surface-2',
            )}
          >
            <CircleCheck className="size-3.5" aria-hidden="true" />
            Closed
          </button>
        </PopoverTrigger>
        {active ? (
          <button
            type="button"
            onClick={turnOff}
            aria-label="Hide closed issues"
            data-testid="closed-turn-off"
            className={cn(
              'flex h-full items-center rounded-r-md border-accent/40 border-l px-1.5 text-accent',
              tabHover,
            )}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        ) : null}
      </span>
      <PopoverContent align="end" aria-label="Closed issues" data-testid="closed-menu">
        <ClosedToggle
          label="Issues"
          testId="toggle-closed-issues"
          checked={issuesShown}
          onChange={(shown) => setWindows(shown ? 'all' : 'none', subIssueWindow)}
        />
        <ClosedToggle
          label="Sub-issues"
          testId="toggle-closed-sub-issues"
          checked={subIssuesShown}
          disabled={!display.showSubIssues}
          onChange={(shown) => setWindows(display.showCompleted, shown ? 'all' : 'none')}
        />
      </PopoverContent>
    </Popover>
  );
}

interface ClosedToggleProps {
  readonly label: string;
  readonly testId: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (shown: boolean) => void;
}

function ClosedToggle({ label, testId, checked, disabled = false, onChange }: ClosedToggleProps) {
  const id = useId();
  return (
    <div className="flex h-8 items-center justify-between gap-3 rounded-md px-2">
      <label htmlFor={id} className={disabled ? 'text-faint' : 'text-text'}>
        {label}
      </label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onCheckedChange={onChange}
      />
    </div>
  );
}
