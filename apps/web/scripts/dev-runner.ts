export type LocalService = 'web' | 'scheduler';
export type LocalSignal = 'SIGINT' | 'SIGTERM';

export interface LocalChild {
  readonly exited: Promise<number>;
  kill(signal: LocalSignal): void;
}

export interface LocalServices {
  readonly scheduler: LocalChild;
  readonly web: LocalChild;
  stop(signal: LocalSignal): void;
}

export function localDevelopmentEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const localEnvironment: Record<string, string> = {};
  for (const [key, value] of Object.entries(environment)) {
    if (value !== undefined) localEnvironment[key] = value;
  }
  localEnvironment['ORBIT_INTERNAL_URL'] = 'http://127.0.0.1:3000';
  return localEnvironment;
}

export function startLocalServices(spawn: (service: LocalService) => LocalChild): LocalServices {
  const web = spawn('web');
  const scheduler = spawn('scheduler');
  let stopped = false;

  return {
    web,
    scheduler,
    stop(signal) {
      if (stopped) return;
      stopped = true;
      web.kill(signal);
      scheduler.kill(signal);
    },
  };
}
