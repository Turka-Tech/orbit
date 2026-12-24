import { cn } from '@/lib/cn.ts';

export function SubIssueGlyph({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 14 14" className={cn('size-3.5 shrink-0', className)} aria-hidden="true">
      <path
        d="M3.5 3.5v5.5a2 2 0 0 0 2 2h4M3.5 5.5h6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.7"
      />
      <circle cx="3.5" cy="2.75" r="1.75" fill="currentColor" />
      <circle cx="10.5" cy="5.5" r="1.5" fill="currentColor" />
      <circle cx="10.5" cy="11" r="1.5" fill="currentColor" />
    </svg>
  );
}
