import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { render, screen } from '@testing-library/react';
import { restoreModulesAfterThisFile } from '../../../tests-support.ts';

await restoreModulesAfterThisFile(['next/navigation']);

let segment: string | null = null;

mock.module('next/navigation', () => ({
  useSelectedLayoutSegment: () => segment,
}));

const { ProjectLayoutFrame } = await import('@/features/projects/project-layout-frame.tsx');

beforeEach(() => {
  segment = null;
});

describe('project layout frame', () => {
  it('uses the full workspace for project issues', () => {
    segment = 'issues';

    render(
      <ProjectLayoutFrame header={<h1>Project details</h1>} aside={<p>Project summary</p>}>
        <p>Project issues</p>
      </ProjectLayoutFrame>,
    );

    expect(screen.getByText('Project issues')).toBeInTheDocument();
    expect(screen.queryByText('Project details')).toBeNull();
    expect(screen.queryByText('Project summary')).toBeNull();
  });

  it('keeps the project frame for the other project pages', () => {
    segment = 'activity';

    render(
      <ProjectLayoutFrame header={<h1>Project details</h1>} aside={<p>Project summary</p>}>
        <p>Project activity</p>
      </ProjectLayoutFrame>,
    );

    expect(screen.getByText('Project details')).toBeInTheDocument();
    expect(screen.getByText('Project summary')).toBeInTheDocument();
    expect(screen.getByText('Project activity')).toBeInTheDocument();
  });
});
