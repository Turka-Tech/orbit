import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, render, screen } from '@testing-library/react';
import { defaultViewConfig } from '../../../src/features/filters/view-config.ts';

let search = '';

mock.module('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/team/eng/issues',
  useSearchParams: () => new URLSearchParams(search),
}));

const { readStoredDisplay, URL_SYNC_DELAY_MS, useViewConfig, writeStoredDisplay } = await import(
  '../../../src/features/filters/use-view-config.ts'
);

type Ordering = 'manual' | 'priority' | 'created' | 'updated';

interface Captured {
  readonly orderBy: string;
  readonly setOrderBy: (value: Ordering) => void;
}

let captured: Captured | null = null;

function Harness() {
  const { config, setConfig } = useViewConfig('team_1', 'list', 'team');
  captured = {
    orderBy: config.orderBy,
    setOrderBy: (value) => setConfig({ ...config, orderBy: value }),
  };
  return null;
}

function ClosedHarness({ page }: { readonly page: 'project' | 'standup' }) {
  const { config, setConfig } = useViewConfig(null, 'board', page);
  return (
    <button type="button" onClick={() => setConfig({ ...config, orderBy: 'priority' })}>
      {config.display.showCompleted}
    </button>
  );
}

const CARRIED: readonly string[] = ['person'];

function CarryingHarness() {
  const { config, setConfig } = useViewConfig('team_1', 'list', 'team', CARRIED);
  captured = {
    orderBy: config.orderBy,
    setOrderBy: (value) => setConfig({ ...config, orderBy: value }),
  };
  return null;
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function urlSearch(): string {
  return window.location.search.replace(/^\?/, '');
}

function setUrl(next: string): void {
  search = next;
  const target = next === '' ? '/team/eng/issues' : `/team/eng/issues?${next}`;
  window.history.replaceState(null, '', target);
}

describe('useViewConfig url sync', () => {
  beforeEach(() => {
    setUrl('');
    captured = null;
    window.localStorage.clear();
  });

  it('applies a change immediately without waiting for a navigation', () => {
    render(<Harness />);
    expect(captured?.orderBy).toBe('manual');

    act(() => captured?.setOrderBy('priority'));

    expect(captured?.orderBy).toBe('priority');
    expect(urlSearch()).toBe('');
  });

  it('collapses a burst of changes into a single url write', async () => {
    render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    act(() => captured?.setOrderBy('created'));
    act(() => captured?.setOrderBy('updated'));
    expect(urlSearch()).toBe('');

    await wait(URL_SYNC_DELAY_MS + 80);

    expect(urlSearch()).toContain('order=updated');
    expect(captured?.orderBy).toBe('updated');
  });

  it('keeps an edit made while the previous write is still in flight', async () => {
    const { rerender } = render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    await wait(URL_SYNC_DELAY_MS + 80);
    expect(urlSearch()).toContain('order=priority');

    act(() => captured?.setOrderBy('created'));
    search = 'order=priority';
    act(() => rerender(<Harness />));
    expect(captured?.orderBy).toBe('created');

    await wait(URL_SYNC_DELAY_MS + 80);

    expect(captured?.orderBy).toBe('created');
    expect(urlSearch()).toContain('order=created');
  });

  it('flushes a pending edit when the view unmounts', () => {
    const { unmount } = render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    expect(urlSearch()).toBe('');

    act(() => unmount());

    expect(urlSearch()).toContain('order=priority');
  });

  it('lets a url the hook did not request win and cancels the pending write', async () => {
    const { rerender } = render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    setUrl('order=created');
    act(() => rerender(<Harness />));

    expect(captured?.orderBy).toBe('created');
    await wait(URL_SYNC_DELAY_MS + 80);
    expect(urlSearch()).toContain('order=created');
  });

  it('carries the saved view parameter through every write', async () => {
    setUrl('view=view_1');
    render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    await wait(URL_SYNC_DELAY_MS + 80);

    expect(urlSearch()).toContain('view=view_1');
    expect(urlSearch()).toContain('order=priority');
  });

  it('shows a saved view as stored instead of mixing in the display kept for the team', () => {
    render(<Harness />);
    act(() => captured?.setOrderBy('priority'));
    cleanup();

    setUrl('view=view_1');
    render(<Harness />);
    expect(captured?.orderBy).toBe('manual');
  });

  it('keeps edits made on a saved view out of the display kept for the team', () => {
    setUrl('view=view_1');
    render(<Harness />);
    act(() => captured?.setOrderBy('priority'));
    cleanup();

    setUrl('');
    render(<Harness />);
    expect(captured?.orderBy).toBe('manual');
  });

  it('does not carry one page default for closed issues over to another page', () => {
    render(<ClosedHarness page="project" />);
    expect(screen.getByRole('button')).toHaveTextContent('none');
    act(() => screen.getByRole('button').click());
    cleanup();

    render(<ClosedHarness page="standup" />);
    expect(screen.getByRole('button')).toHaveTextContent('all');
  });

  it('carries a param the page owns through a write it did not make', async () => {
    setUrl('person=user_bo');
    render(<CarryingHarness />);

    act(() => captured?.setOrderBy('priority'));
    await wait(URL_SYNC_DELAY_MS + 80);

    expect(urlSearch()).toContain('person=user_bo');
    expect(urlSearch()).toContain('order=priority');
  });

  it('carries the value the url holds when the write fires, not when it was queued', async () => {
    render(<CarryingHarness />);

    act(() => captured?.setOrderBy('priority'));
    window.history.replaceState(null, '', '/team/eng/issues?person=user_bo');
    await wait(URL_SYNC_DELAY_MS + 80);

    expect(urlSearch()).toContain('person=user_bo');
    expect(urlSearch()).toContain('order=priority');
  });

  it('leaves a param no page claims out of the url', async () => {
    setUrl('stray=1');
    render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    await wait(URL_SYNC_DELAY_MS + 80);

    expect(urlSearch()).toBe('order=priority');
  });

  it('writes nothing when the config already matches the url', async () => {
    setUrl('order=priority');
    render(<Harness />);

    act(() => captured?.setOrderBy('priority'));
    await wait(URL_SYNC_DELAY_MS + 80);

    expect(urlSearch()).toBe('order=priority');
  });
});

describe('display settings saved before sub-issues were shown by default', () => {
  const key = 'orbit.display.team_1.list';
  const properties = ['priority', 'identifier', 'status'];
  const saved = { groupBy: 'state', orderBy: 'manual', showSubIssues: true, properties };

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('gains sub-issues once', () => {
    window.localStorage.setItem(key, JSON.stringify(saved));
    expect(readStoredDisplay('team_1', 'list')?.properties).toEqual([
      'priority',
      'identifier',
      'status',
      'subIssues',
    ]);
  });

  it('leaves sub-issues off when they were turned off since', () => {
    const fallback = defaultViewConfig('list');
    writeStoredDisplay(
      'team_1',
      'list',
      { ...fallback, display: { ...fallback.display, properties: ['priority'] } },
      fallback,
    );
    expect(readStoredDisplay('team_1', 'list')?.properties).toEqual(['priority']);
  });
});
