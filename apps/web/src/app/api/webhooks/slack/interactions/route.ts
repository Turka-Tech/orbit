import { verifySlackSignature } from '@orbit/services';
import {
  slackIntegrationUnavailable,
  slackRolloutConfigured,
} from '@/lib/integrations/slack-capability.ts';
import {
  handleSlackInteraction,
  slackInteractionSchema,
} from '@/lib/integrations/slack-task-capture.ts';

const SIGNATURE_HEADER = 'x-slack-signature';
const TIMESTAMP_HEADER = 'x-slack-request-timestamp';

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  if (!slackRolloutConfigured()) return slackIntegrationUnavailable();
  const raw = await request.text();
  const signature = request.headers.get(SIGNATURE_HEADER) ?? '';
  const timestamp = request.headers.get(TIMESTAMP_HEADER) ?? '';
  const signingSecret = process.env['SLACK_SIGNING_SECRET'] ?? '';
  if (!verifySlackSignature(raw, timestamp, signature, signingSecret)) {
    return Response.json({ error: 'invalid signature' }, { status: 401 });
  }
  const encoded = new URLSearchParams(raw).get('payload');
  if (encoded === null) return Response.json({ error: 'invalid payload' }, { status: 400 });
  let payload: unknown;
  try {
    payload = JSON.parse(encoded);
  } catch {
    return Response.json({ error: 'invalid payload' }, { status: 400 });
  }
  const parsed = slackInteractionSchema.safeParse(payload);
  if (!parsed.success) return Response.json({});
  try {
    const response = await handleSlackInteraction(
      parsed.data,
      process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000',
    );
    return Response.json(response ?? {});
  } catch (error) {
    console.error('[orbit] Slack interaction processing failed.', error);
    return Response.json({});
  }
}
