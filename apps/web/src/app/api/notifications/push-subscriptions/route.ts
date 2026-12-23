import {
  pushVapidConfiguration,
  registerPushSubscription,
  removePushSubscription,
} from '@orbit/services/notifications';
import { notificationPushSubscriptionDeleteSchema } from '@orbit/shared/validators';
import { apiContext, handleRoute, readJson } from '@/lib/api/handler.ts';

export async function GET(): Promise<Response> {
  return await handleRoute(async () => {
    await apiContext();
    const configuration = pushVapidConfiguration();
    return {
      available: configuration !== null,
      publicKey: configuration?.publicKey ?? null,
    };
  });
}

export async function POST(request: Request): Promise<Response> {
  return await handleRoute(async () => {
    const { principal } = await apiContext();
    if (pushVapidConfiguration() === null) {
      return Response.json({ error: 'Push delivery is not configured.' }, { status: 503 });
    }
    await registerPushSubscription(principal.userId, await readJson(request));
    return Response.json({ ok: true }, { status: 201 });
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return await handleRoute(async () => {
    const { principal } = await apiContext();
    const subscription = notificationPushSubscriptionDeleteSchema.parse(await readJson(request));
    await removePushSubscription(principal.userId, subscription.endpoint);
    return { ok: true };
  });
}
