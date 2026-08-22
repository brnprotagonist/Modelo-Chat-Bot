import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

async function start(): Promise<void> {
  const env = parseEnv();
  const app = await buildApp();

  try {
    await app.listen({ host: '0.0.0.0', port: env.PORT });
  } catch (error) {
    app.log.error(error);
    process.exitCode = 1;
  }
}

await start();
