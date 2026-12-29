import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/ui/toast.tsx';
import { TooltipProvider } from '@/components/ui/tooltip.tsx';
import { HOTKEY_PRIORITY, HotkeyProvider, useHotkey } from '@/lib/keyboard/index.ts';
import { queryKeys } from '@/lib/query/keys.ts';
import type { IssueDetail, IssueReminder } from '@/lib/query/schemas.ts';

const pushed: string[] = [];

mock.module('next/navigation', () => ({
  useRouter: () => ({ push: (path: string) => pushed.push(path) }),
  usePathname: () => '/issue/ENG-1',
}));

const { IssueReminderMenu } = await import('@/features/issues/issue-reminder.tsx');

interface SentRequest {
  readonly method: string;
  readonly url: string;
  readonly remindAt: string | null;
}

const originalFetch = globalThis.fetch;
const sent: SentRequest[] = [];
let pushReady = true;
let refuses = false;

const leaked: string[] = [];

function Harness() {
  useHotkey('c', () => leaked.push('c'), { label: 'Create issue' });
  const { data } = useQuery<IssueDetail>({ queryKey: queryKeys.issue('ENG-1'), enabled: false });
  return (
    <IssueReminderMenu
      issueId="issue_1"
      reminder={data?.reminder ?? null}
      hotkeyPriority={HOTKEY_PRIORITY.surface}
    />
  );
}

function mount(reminder: IssueReminder | null = null): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.issue('ENG-1'), { issue: { id: 'issue_1' }, reminder });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <HotkeyProvider>
            <Harness />
          </HotkeyProvider>
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const user = userEvent.setup({ pointerEventsCheck: 0 });

function trigger(): HTMLElement {
  return screen.getByTestId('reminder-trigger');
}

beforeEach(() => {
  pushed.length = 0;
  sent.length = 0;
  leaked.length = 0;
  pushReady = true;
  refuses = false;
  globalThis.fetch = mock((input: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    const method = init?.method ?? 'GET';
    sent.push({ method, url: String(input), remindAt: body.remindAt ?? null });
    if (refuses) {
      return Promise.resolve(
        Response.json({ error: { code: 'internal', message: 'No luck.' } }, { status: 500 }),
      );
    }
    return Promise.resolve(
      Response.json(
        method === 'DELETE'
          ? { reminder: null }
          : { reminder: { id: 'reminder_1', remindAt: body.remindAt }, pushReady },
      ),
    );
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('the issue reminder menu', () => {
  it('opens from the keyboard and saves a preset', async () => {
    mount();
    await user.keyboard('{Shift>}h{/Shift}');
    await user.click(await screen.findByTestId('reminder-tomorrow'));

    await screen.findByText(/^Reminder set for Tomorrow/, { selector: 'li *' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT', url: '/api/issues/issue_1/reminder' });
    expect(new Date(sent[0]?.remindAt ?? '').getHours()).toBe(9);
    expect(trigger().textContent).toStartWith('Tomorrow, ');
    expect(screen.queryByTestId('toast-action')).toBeNull();
  });

  it('keeps typing in the menu away from page shortcuts', async () => {
    mount();
    await user.keyboard('c');
    expect(leaked).toEqual(['c']);

    await user.click(trigger());
    await screen.findByTestId('reminder-menu');
    await user.keyboard('c{Enter}');

    await screen.findByTestId('reminder-dialog');
    expect(leaked).toEqual(['c']);
  });

  it('points to notification settings when push cannot reach the person', async () => {
    pushReady = false;
    mount();
    await user.click(trigger());
    await user.click(await screen.findByTestId('reminder-1-hour'));
    await user.click(await screen.findByTestId('toast-action'));

    expect(pushed).toEqual(['/settings/notifications']);
  });

  it('refuses a past custom time and accepts a future one', async () => {
    mount();
    await user.click(trigger());
    await user.click(await screen.findByTestId('reminder-custom'));
    const input = await screen.findByTestId('reminder-input');

    fireEvent.change(input, { target: { value: '2020-01-01T09:00' } });
    await user.click(screen.getByTestId('reminder-save'));
    expect((await screen.findByRole('alert')).textContent).toContain('future');
    expect(sent).toEqual([]);

    fireEvent.change(input, { target: { value: '2099-01-01T09:30' } });
    await user.click(screen.getByTestId('reminder-save'));
    await waitFor(() =>
      expect(sent.map((request) => request.remindAt)).toEqual([
        new Date(2099, 0, 1, 9, 30).toISOString(),
      ]),
    );
    await waitFor(() => expect(screen.queryByTestId('reminder-dialog')).toBeNull());
  });

  it('removes an existing reminder', async () => {
    mount({ id: 'reminder_1', remindAt: new Date(2099, 0, 1, 9).toISOString() });
    await user.click(trigger());
    await user.click(await screen.findByTestId('reminder-clear'));

    await waitFor(() => expect(sent.map((request) => request.method)).toEqual(['DELETE']));
    expect(trigger().textContent).toBe('Remind me');
  });

  it('restores the previous reminder when the server refuses', async () => {
    refuses = true;
    mount({ id: 'reminder_1', remindAt: new Date(2099, 0, 1, 9).toISOString() });
    await user.click(trigger());
    await user.click(await screen.findByTestId('reminder-20-minutes'));

    await screen.findByText('Could not change your reminder');
    expect(trigger().textContent).toContain('2099');
  });
});
