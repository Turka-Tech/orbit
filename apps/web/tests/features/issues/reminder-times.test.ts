import { describe, expect, it } from 'bun:test';
import {
  reminderLabel,
  reminderPresets,
  toDateTimeInput,
} from '@/features/issues/reminder-times.ts';

function presetTimes(now: Date): Record<string, string> {
  return Object.fromEntries(
    reminderPresets(now).map((preset) => [preset.id, toDateTimeInput(preset.at)]),
  );
}

describe('reminderPresets', () => {
  it('offers the Slack style choices from a weekday afternoon', () => {
    expect(presetTimes(new Date(2026, 11, 30, 16, 45))).toEqual({
      '20-minutes': '2026-12-30T17:05',
      '1-hour': '2026-12-30T17:45',
      '3-hours': '2026-12-30T19:45',
      tomorrow: '2026-12-31T09:00',
      'next-week': '2027-01-04T09:00',
    });
  });

  it('moves next week a full week ahead on a Monday', () => {
    expect(presetTimes(new Date(2026, 11, 28, 8, 0))['next-week']).toBe('2027-01-04T09:00');
  });
});

describe('reminderLabel', () => {
  const now = new Date(2026, 11, 28, 8, 0);

  it('names today and tomorrow, and dates anything later', () => {
    expect(reminderLabel(new Date(2026, 11, 28, 15, 0), now)).toStartWith('Today, ');
    expect(reminderLabel(new Date(2026, 11, 29, 9, 0), now)).toStartWith('Tomorrow, ');
    expect(reminderLabel(new Date(2027, 0, 4, 9, 0), now)).toContain('2027');
  });
});
