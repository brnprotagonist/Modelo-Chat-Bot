import { onTestFinished } from 'vitest';
import { buildApp as buildProductionApp } from '../src/app.js';

// Failed assertions must not leave workers running and consuming the next test's jobs.
export async function buildApp(options: Parameters<typeof buildProductionApp>[0]) {
  const app = await buildProductionApp(options);
  onTestFinished(() => app.close());
  return app;
}
