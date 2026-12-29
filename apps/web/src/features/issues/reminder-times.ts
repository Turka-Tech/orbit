const MINUTE_MS = 60_000;
const MORNING_HOUR = 9;
const MONDAY = 1;

export interface ReminderPreset {
  readonly id: string;
  readonly label: string;
  readonly at: Date;
}

function morningIn(now: Date, days: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, MORNING_HOUR);
}

export function tomorrowMorning(now: Date): Date {
  return morningIn(now, 1);
}

function daysUntilNextMonday(now: Date): number {
  return (MONDAY - now.getDay() + 7) % 7 || 7;
}

export function reminderPresets(now: Date): readonly ReminderPreset[] {
  const after = (minutes: number) => new Date(now.getTime() + minutes * MINUTE_MS);
  return [
    { id: '20-minutes', label: 'In 20 minutes', at: after(20) },
    { id: '1-hour', label: 'In 1 hour', at: after(60) },
    { id: '3-hours', label: 'In 3 hours', at: after(180) },
    { id: 'tomorrow', label: 'Tomorrow', at: tomorrowMorning(now) },
    { id: 'next-week', label: 'Next week', at: morningIn(now, daysUntilNextMonday(now)) },
  ];
}

export function reminderLabel(at: Date, now: Date): string {
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return `Today, ${time}`;
  if (at.toDateString() === tomorrowMorning(now).toDateString()) return `Tomorrow, ${time}`;
  const day = at.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${day}, ${time}`;
}

export function toDateTimeInput(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = [
    String(at.getFullYear()).padStart(4, '0'),
    pad(at.getMonth() + 1),
    pad(at.getDate()),
  ];
  return `${day.join('-')}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
