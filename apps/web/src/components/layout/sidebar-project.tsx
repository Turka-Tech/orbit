'use client';

import { ChevronRight, CircleDot, FolderKanban } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Collapsible } from '@/components/ui/collapsible.tsx';
import { Tooltip } from '@/components/ui/tooltip.tsx';
import { cn } from '@/lib/cn.ts';
import type { NavProjectNode } from '@/lib/navigation.ts';

export interface SidebarProjectProps {
  readonly project: NavProjectNode;
  readonly open: boolean;
  readonly collapsed: boolean;
  readonly touch: boolean;
  readonly onToggle: () => void;
  readonly onNavigate: (() => void) | null;
}

export function SidebarProject({
  project,
  open,
  collapsed,
  touch,
  onToggle,
  onNavigate,
}: SidebarProjectProps) {
  const pathname = usePathname();
  const base = `/projects/${project.slug}`;
  const withinProject = pathname === base || pathname.startsWith(`${base}/`);

  const tile = (
    <span
      className="flex size-4 shrink-0 items-center justify-center rounded-sm text-accent"
      aria-hidden="true"
    >
      <FolderKanban className="size-3.5" strokeWidth={1.75} />
    </span>
  );

  if (collapsed) {
    const link = (
      <Link
        href={project.href}
        aria-current={withinProject ? 'page' : undefined}
        {...(onNavigate === null ? {} : { onClick: onNavigate })}
        className={cn(
          'flex h-7 items-center justify-center rounded-md 3xl:h-8',
          'transition-colors duration-[var(--duration-fast)]',
          withinProject ? 'bg-surface-2' : 'hover:bg-surface-2/70',
        )}
      >
        {tile}
      </Link>
    );
    return touch ? (
      link
    ) : (
      <Tooltip label={project.name} side="right">
        {link}
      </Tooltip>
    );
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        data-testid={`project-toggle-${project.slug}`}
        className={cn(
          'group flex w-full items-center gap-2 rounded-md px-2 text-dense',
          'transition-colors duration-[var(--duration-fast)] ease-[var(--ease-out-orbit)]',
          touch ? 'h-11 gap-3 px-3' : 'h-7 3xl:h-8',
          withinProject && !open ? 'text-text' : 'text-muted',
          'hover:bg-surface-2/70 hover:text-text',
        )}
      >
        {tile}
        <span className="min-w-0 flex-1 truncate text-left font-medium">{project.name}</span>
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-faint transition-transform duration-[var(--duration-fast)]',
            open && 'rotate-90',
          )}
          aria-hidden="true"
        />
      </button>
      <Collapsible open={open}>
        <div className="relative mt-0.5 mb-1 flex flex-col gap-0.5 pl-6">
          <div className="absolute top-0 bottom-1 left-[15px] w-px bg-border" aria-hidden="true" />
          {project.children.map((child) => {
            const Icon = child.icon ?? CircleDot;
            const active = pathname === child.href || pathname.startsWith(`${child.href}/`);
            return (
              <Link
                key={child.href}
                href={child.href}
                aria-current={active ? 'page' : undefined}
                {...(onNavigate === null ? {} : { onClick: onNavigate })}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2 text-dense',
                  'transition-colors duration-[var(--duration-fast)] ease-[var(--ease-out-orbit)]',
                  touch ? 'h-10' : 'h-7 3xl:h-8',
                  active
                    ? 'bg-surface-2 font-medium text-text'
                    : 'text-muted hover:bg-surface-2/70 hover:text-text',
                )}
              >
                <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{child.label}</span>
              </Link>
            );
          })}
        </div>
      </Collapsible>
    </div>
  );
}
