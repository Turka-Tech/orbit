import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { db } from '@orbit/db';
import type { PushVapidConfiguration } from '@orbit/services';
import type { DeferredWork } from '../../../src/lib/background/work.ts';

const core = await import('@orbit/core');
const services = await import('@orbit/services');
const deliverPendingPushNotifications = mock(() => Promise.resolve(2));
const pushVapidConfiguration = mock((): PushVapidConfiguration | null => ({
  subject: 'mailto:notifications@example.com',
  publicKey: 'public-key',
  privateKey: 'private-key',
}));
const previousPaused = process.env['NOTIFICATION_PROVIDERS_PAUSED'];

mock.module('@orbit/core', () => ({ ...core, deliverPendingPushNotifications }));
mock.module('@orbit/services', () => ({ ...services, pushVapidConfiguration }));

const { performDeferredWork } = await import('../../../src/lib/background/perform.ts');

afterAll(() => {
  if (previousPaused === undefined) delete process.env['NOTIFICATION_PROVIDERS_PAUSED'];
  else process.env['NOTIFICATION_PROVIDERS_PAUSED'] = previousPaused;
  mock.module('@orbit/core', () => core);
  mock.module('@orbit/services', () => services);
});

beforeEach(() => {
  process.env['NOTIFICATION_PROVIDERS_PAUSED'] = 'false';
  deliverPendingPushNotifications.mockClear();
  pushVapidConfiguration.mockClear();
  pushVapidConfiguration.mockImplementation((): PushVapidConfiguration | null => ({
    subject: 'mailto:notifications@example.com',
    publicKey: 'public-key',
    privateKey: 'private-key',
  }));
});

describe('performDeferredWork', () => {
  it('drains queued push deliveries when push is configured', async () => {
    const work: DeferredWork = { kind: 'notification-push-delivery' };

    await performDeferredWork(work);

    expect(pushVapidConfiguration).toHaveBeenCalledTimes(1);
    expect(deliverPendingPushNotifications).toHaveBeenCalledWith(db, 100);
  });

  it('skips push delivery when providers are paused', async () => {
    process.env['NOTIFICATION_PROVIDERS_PAUSED'] = 'true';

    await performDeferredWork({ kind: 'notification-push-delivery' });

    expect(pushVapidConfiguration).not.toHaveBeenCalled();
    expect(deliverPendingPushNotifications).not.toHaveBeenCalled();
  });

  it('skips push delivery when VAPID is not configured', async () => {
    pushVapidConfiguration.mockImplementation(() => null);

    await performDeferredWork({ kind: 'notification-push-delivery' });

    expect(pushVapidConfiguration).toHaveBeenCalledTimes(1);
    expect(deliverPendingPushNotifications).not.toHaveBeenCalled();
  });
});
