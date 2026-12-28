'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';

export interface ProjectLayoutFrameProps {
  readonly header: ReactNode;
  readonly aside: ReactNode;
  readonly children: ReactNode;
}

export function ProjectLayoutFrame({ header, aside, children }: ProjectLayoutFrameProps) {
  const segment = useSelectedLayoutSegment();
  if (segment === 'issues') return children;

  return (
    <div className="flex flex-col gap-6 px-6 py-6">
      {header}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">{children}</div>
        {aside}
      </div>
    </div>
  );
}
