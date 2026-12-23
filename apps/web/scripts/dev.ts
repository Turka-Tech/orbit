import { localDevelopmentEnvironment, startLocalServices } from './dev-runner.ts';

const environment = localDevelopmentEnvironment(process.env);

const services = startLocalServices((service) => {
  const command =
    service === 'web' ? ['bun', 'next', 'dev', '--port', '3000'] : ['bun', 'src/scheduler.ts'];
  return Bun.spawn(command, {
    env: environment,
    stdin: service === 'web' ? 'inherit' : 'ignore',
    stdout: 'inherit',
    stderr: 'inherit',
  });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => services.stop(signal));
}

const result = await Promise.race([services.web.exited, services.scheduler.exited]);
services.stop('SIGTERM');
await Promise.all([services.web.exited, services.scheduler.exited]);
process.exitCode = result;
