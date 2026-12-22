import { describe, expect, it } from 'bun:test';
import {
  type LocalChild,
  type LocalService,
  type LocalSignal,
  localDevelopmentEnvironment,
  startLocalServices,
} from '../../scripts/dev-runner.ts';

function child(signals: LocalSignal[]): LocalChild {
  return {
    exited: Promise.resolve(0),
    kill: (signal) => signals.push(signal),
  };
}

describe('local development services', () => {
  it('gives local children a loopback scheduler URL even when the environment has the Docker URL', () => {
    expect(
      localDevelopmentEnvironment({
        ORBIT_INTERNAL_URL: 'http://web:3000',
        DATABASE_NAME: 'orbit',
      }),
    ).toEqual({
      ORBIT_INTERNAL_URL: 'http://127.0.0.1:3000',
      DATABASE_NAME: 'orbit',
    });
  });

  it('starts the web app and scheduler together and stops both once', () => {
    const started: LocalService[] = [];
    const webSignals: LocalSignal[] = [];
    const schedulerSignals: LocalSignal[] = [];
    const services = startLocalServices((service) => {
      started.push(service);
      return service === 'web' ? child(webSignals) : child(schedulerSignals);
    });

    expect(started).toEqual(['web', 'scheduler']);

    services.stop('SIGTERM');
    services.stop('SIGINT');

    expect(webSignals).toEqual(['SIGTERM']);
    expect(schedulerSignals).toEqual(['SIGTERM']);
  });
});
