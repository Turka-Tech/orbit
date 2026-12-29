import { clearIssueReminder, setIssueReminder } from '@orbit/core';
import { handle, publish, readJson } from '@/lib/api/handler.ts';

interface RouteContext {
  readonly params: Promise<{ id: string }>;
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  const body = await readJson(request);
  return await handle(async (principal) => {
    const { actions, ...result } = await setIssueReminder(principal, id, body);
    await publish(actions);
    return result;
  });
}

export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return await handle(async (principal) => {
    const { actions } = await clearIssueReminder(principal, id);
    await publish(actions);
    return { reminder: null };
  });
}
