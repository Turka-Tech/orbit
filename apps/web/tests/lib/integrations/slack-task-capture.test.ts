import { describe, expect, it } from 'bun:test';
import {
  slackInteractionSchema,
  suggestedSlackTaskTitle,
} from '@/lib/integrations/slack-task-capture.ts';

describe('Slack task capture interaction inputs', () => {
  it('uses the selected message as the suggested title and strips mentions', () => {
    expect(
      suggestedSlackTaskTitle('<@U123> please fix checkout validation. Follow up tomorrow.'),
    ).toBe('please fix checkout validation.');
  });

  it('requests a title when the selected message has no task text', () => {
    expect(suggestedSlackTaskTitle('<@U123>')).toBe('');
    expect(suggestedSlackTaskTitle('   ')).toBe('');
  });

  it('accepts only the registered Slack message shortcut', () => {
    const payload = {
      type: 'message_action',
      callback_id: 'orbit_create_task',
      trigger_id: 'trigger-1',
      team: { id: 'T1' },
      user: { id: 'U1' },
      channel: { id: 'C1', name: 'payments-issues' },
      message: { ts: '1720000000.000001', text: 'Fix checkout validation' },
    };
    expect(slackInteractionSchema.safeParse(payload).success).toBe(true);
    expect(
      slackInteractionSchema.safeParse({ ...payload, callback_id: 'different_action' }).success,
    ).toBe(false);
  });
});
