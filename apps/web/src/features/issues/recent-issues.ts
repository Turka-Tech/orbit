'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { z } from 'zod';
import type { Issue } from '@/lib/query/schemas.ts';
import { useWorkspace } from './workspace-provider.tsx';

export const RECENT_ISSUE_LIMIT = 5;

const STORAGE_PREFIX = 'orbit:recent-issues:';

const recentIssuesSchema = z.array(
  z.object({ id: z.string(), identifier: z.string(), title: z.string() }),
);

export type RecentIssue = z.infer<typeof recentIssuesSchema>[number];

const NONE: readonly RecentIssue[] = [];

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function notify(): void {
  for (const listener of listeners) listener();
}

function readRaw(key: string | null): string | null {
  if (key === null) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parse(raw: string | null): readonly RecentIssue[] {
  if (raw === null) return NONE;
  try {
    return recentIssuesSchema.safeParse(JSON.parse(raw)).data ?? NONE;
  } catch {
    return NONE;
  }
}

function write(key: string, issues: readonly RecentIssue[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(issues));
  } catch {
    return;
  }
  notify();
}

export function recentIssuesKey(userId: string, organizationId: string): string {
  return `${STORAGE_PREFIX}${userId}:${organizationId}`;
}

export function recordRecentIssue(key: string, { id, identifier, title }: RecentIssue): void {
  const others = parse(readRaw(key)).filter((entry) => entry.id !== id);
  write(key, [{ id, identifier, title }, ...others].slice(0, RECENT_ISSUE_LIMIT));
}

export function dropRecentIssues(key: string, identifiers: readonly string[]): void {
  const current = parse(readRaw(key));
  const kept = current.filter((entry) => !identifiers.includes(entry.identifier));
  if (kept.length !== current.length) write(key, kept);
}

export function forgetRecentIssues(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(STORAGE_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    return;
  }
  notify();
}

export function useRecentIssuesKey(): string | null {
  const { userId, organizationId = null } = useWorkspace();
  return userId === null || organizationId === null
    ? null
    : recentIssuesKey(userId, organizationId);
}

export function useRecentIssues(): readonly RecentIssue[] {
  const key = useRecentIssuesKey();
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(key),
    () => null,
  );
  return useMemo(() => parse(raw), [raw]);
}

export interface OpenedIssue {
  readonly identifier: string;
  readonly issue: Issue | undefined;
  readonly missing: boolean;
  readonly enabled: boolean;
}

export function useRecordOpenedIssue({ identifier, issue, missing, enabled }: OpenedIssue): void {
  const key = useRecentIssuesKey();
  const id = issue?.id;
  const canonicalIdentifier = issue?.identifier;
  const title = issue?.title;

  useEffect(() => {
    if (key === null) return;
    if (missing) {
      dropRecentIssues(key, [identifier]);
      return;
    }
    if (!enabled) return;
    if (id === undefined || canonicalIdentifier === undefined || title === undefined) return;
    recordRecentIssue(key, { id, identifier: canonicalIdentifier, title });
  }, [key, missing, enabled, identifier, id, canonicalIdentifier, title]);
}
