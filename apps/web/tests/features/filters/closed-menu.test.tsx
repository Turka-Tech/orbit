import { describe, expect, it } from 'bun:test';
import type { DisplayOptions } from '@orbit/shared/filters';
import { completedSubIssueWindow, defaultDisplayOptions } from '@orbit/shared/filters';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ClosedMenu } from '@/features/filters/closed-menu.tsx';

let latest: DisplayOptions;

function Harness({ initial }: { readonly initial: DisplayOptions }) {
  const [display, setDisplay] = useState(initial);
  latest = display;
  return <ClosedMenu display={display} onChange={setDisplay} />;
}

async function open(patch: Partial<DisplayOptions> = {}) {
  const user = userEvent.setup();
  render(<Harness initial={{ ...defaultDisplayOptions('list'), ...patch }} />);
  await user.click(screen.getByTestId('closed-menu-trigger'));
  return user;
}

describe('closed menu', () => {
  it('turns on with only issues selected and opens the switches in one click', async () => {
    await open({ showCompleted: 'none' });

    expect(latest.showCompleted).toBe('all');
    expect(latest.showCompletedSubIssues).toBe('none');
    expect(screen.getByRole('switch', { name: 'Issues' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Sub-issues' })).not.toBeChecked();
  });

  it('keeps the selection when the switches are dismissed and reopened', async () => {
    const user = await open({ showCompleted: 'none' });
    await user.click(screen.getByRole('switch', { name: 'Sub-issues' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('closed-menu')).not.toBeInTheDocument());
    expect(screen.getByTestId('closed-turn-off')).toBeInTheDocument();

    await user.click(screen.getByTestId('closed-menu-trigger'));
    expect(screen.getByRole('switch', { name: 'Issues' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Sub-issues' })).toBeChecked();
  });

  it('turns everything off from the close button and then drops that button', async () => {
    const user = userEvent.setup();
    render(<Harness initial={defaultDisplayOptions('list')} />);
    await user.click(screen.getByRole('button', { name: 'Hide closed issues' }));

    expect(latest.showCompleted).toBe('none');
    expect(completedSubIssueWindow(latest)).toBe('none');
    expect(screen.queryByTestId('closed-turn-off')).not.toBeInTheDocument();
    expect(screen.queryByTestId('closed-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('closed-menu-trigger')).toHaveFocus();
  });

  it('hides closed issues while leaving closed sub-issues shown', async () => {
    const user = await open();
    await user.click(screen.getByRole('switch', { name: 'Issues' }));

    expect(latest.showCompleted).toBe('none');
    expect(latest.showCompletedSubIssues).toBe('all');
    expect(screen.getByRole('switch', { name: 'Sub-issues' })).toBeChecked();
  });

  it('returns to the untouched display when a switch is flipped back', async () => {
    const user = await open();
    await user.click(screen.getByRole('switch', { name: 'Sub-issues' }));
    expect(latest.showCompletedSubIssues).toBe('none');
    await user.click(screen.getByRole('switch', { name: 'Sub-issues' }));

    expect(latest).toEqual(defaultDisplayOptions('list'));
  });

  it('keeps the completed window of issues when only sub-issues change', async () => {
    const user = await open({ showCompleted: 'week' });
    await user.click(screen.getByRole('switch', { name: 'Sub-issues' }));

    expect(latest.showCompleted).toBe('week');
    expect(latest.showCompletedSubIssues).toBe('none');
  });

  it('disables the sub-issue switch while sub-issues are hidden', async () => {
    await open({ showSubIssues: false });

    const toggle = screen.getByRole('switch', { name: 'Sub-issues' });
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
  });
});
