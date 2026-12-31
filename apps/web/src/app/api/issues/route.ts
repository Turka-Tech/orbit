import { createIssue, listIssues } from '@orbit/core';
import {
  issueFilterSchema,
  MOBILE_AUTH_READ_SCOPE,
  paginationSchema,
} from '@orbit/shared/validators';
import {
  handle,
  handleWithMobileAuth,
  publish,
  readJson,
  searchParamsOf,
} from '@/lib/api/handler.ts';
import { attachIssueDecorations } from '@/lib/api/issues.ts';

const listSchema = issueFilterSchema.extend(paginationSchema.shape);

export async function GET(request: Request): Promise<Response> {
  return await handleWithMobileAuth(request, MOBILE_AUTH_READ_SCOPE, async (principal) => {
    const filter = listSchema.parse(searchParamsOf(request));
    const page = await listIssues(principal, filter);
    return {
      issues: await attachIssueDecorations(page.issues, principal.organizationId),
      nextCursor: page.nextCursor,
    };
  });
}

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  return await handle(async (principal) => {
    const created = await createIssue(principal, body);
    await publish(created.actions);
    const [issue] = await attachIssueDecorations([created.issue], principal.organizationId);
    return { issue };
  });
}
