'use client';

import { AlarmClock, AlarmClockOff, CalendarClock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { Input } from '@/components/ui/input.tsx';
import { useToast } from '@/components/ui/toast.tsx';
import { Tooltip } from '@/components/ui/tooltip.tsx';
import { cn } from '@/lib/cn.ts';
import { useHotkey } from '@/lib/keyboard/index.ts';
import type { IssueReminder } from '@/lib/query/schemas.ts';
import { useIssueReminder } from '@/lib/query/use-issue-reminder.ts';
import {
  reminderLabel,
  reminderPresets,
  toDateTimeInput,
  tomorrowMorning,
} from './reminder-times.ts';

export const REMINDER_BINDING = 'shift+h';

interface CustomReminderDialogProps {
  readonly initial: Date;
  readonly onClose: () => void;
  readonly onPick: (at: Date) => void;
}

function CustomReminderDialog({ initial, onClose, onPick }: CustomReminderDialogProps) {
  const inputId = useId();
  const [value, setValue] = useState(() => toDateTimeInput(initial));
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const at = new Date(value);
    if (Number.isNaN(at.getTime()) || at <= new Date()) {
      setError('Choose a date and time in the future.');
      return;
    }
    onPick(at);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-sm" data-testid="reminder-dialog">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle className="font-medium text-text">Set a reminder</DialogTitle>
            <DialogDescription className="text-muted text-xs">
              Only you will be reminded about this issue.
            </DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1 text-muted text-xs" htmlFor={inputId}>
            Date and time
            <Input
              id={inputId}
              type="datetime-local"
              value={value}
              data-testid="reminder-input"
              aria-invalid={error !== null}
              aria-describedby={error === null ? undefined : `${inputId}-error`}
              onChange={(event) => {
                setValue(event.currentTarget.value);
                setError(null);
              }}
            />
          </label>
          {error === null ? null : (
            <p id={`${inputId}-error`} className="mt-1 text-danger text-xs" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit" data-testid="reminder-save">
              Remind me
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface IssueReminderMenuProps {
  readonly issueId: string;
  readonly reminder: IssueReminder | null | undefined;
  readonly disabled?: boolean;
  readonly hotkeyPriority: number;
}

export function IssueReminderMenu({
  issueId,
  reminder: saved,
  disabled = false,
  hotkeyPriority,
}: IssueReminderMenuProps) {
  const reminder = saved ?? null;
  const router = useRouter();
  const { toast } = useToast();
  const { save, clear } = useIssueReminder(issueId, reminder);
  const [open, setOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);

  useHotkey(REMINDER_BINDING, () => setOpen(true), {
    label: 'Remind me about this issue',
    section: 'Issues',
    scope: 'issues',
    priority: hotkeyPriority,
    enabled: !disabled,
  });

  const now = new Date();
  const presets = reminderPresets(now);
  const current = reminder === null ? null : new Date(reminder.remindAt);
  const label = current === null ? 'Remind me' : reminderLabel(current, now);

  const pick = (at: Date) => {
    setCustomOpen(false);
    save.mutate(at, {
      onSuccess: ({ pushReady }) =>
        toast({
          title: `Reminder set for ${reminderLabel(at, new Date())}`,
          tone: 'success',
          ...(pushReady
            ? {}
            : {
                description: 'It will arrive in your inbox. Turn on push to get a browser alert.',
                action: {
                  label: 'Turn on push',
                  onSelect: () => router.push('/settings/notifications'),
                },
              }),
        }),
    });
  };

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <Tooltip
          label={current === null ? 'Remind me' : `Reminder set for ${label}`}
          shortcut={['shift', 'h']}
          side="bottom"
        >
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              data-testid="reminder-trigger"
              aria-label={current === null ? 'Remind me' : `Reminder set for ${label}`}
            >
              <AlarmClock
                className={cn('size-3.5', current !== null && 'text-accent')}
                aria-hidden="true"
              />
              <span className="hidden @2xl:inline">{label}</span>
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent
          align="end"
          className="min-w-64"
          data-testid="reminder-menu"
          onKeyDown={(event) => event.stopPropagation()}
        >
          <DropdownMenuLabel>Remind me</DropdownMenuLabel>
          {presets.map((preset) => (
            <DropdownMenuItem
              key={preset.id}
              data-testid={`reminder-${preset.id}`}
              onSelect={() => pick(preset.at)}
            >
              {preset.label}
              <DropdownMenuShortcut>{reminderLabel(preset.at, now)}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="reminder-custom" onSelect={() => setCustomOpen(true)}>
            <CalendarClock className="size-3.5" aria-hidden="true" />
            Custom date and time
          </DropdownMenuItem>
          {current === null ? null : (
            <DropdownMenuItem data-testid="reminder-clear" onSelect={() => clear.mutate()}>
              <AlarmClockOff className="size-3.5" aria-hidden="true" />
              Remove reminder
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {customOpen ? (
        <CustomReminderDialog
          initial={current ?? tomorrowMorning(now)}
          onClose={() => setCustomOpen(false)}
          onPick={pick}
        />
      ) : null}
    </>
  );
}
