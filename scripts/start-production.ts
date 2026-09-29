import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { useAgenticSalesRuntime } from '../apps/api/src/config/env.js';

const requestedRuntime = process.env.SALES_AGENT_RUNTIME ?? 'legacy';
const runtime = useAgenticSalesRuntime(
  process.env.SALES_AGENT_RUNTIME,
  process.env.ALLOW_AGENTIC_SALES_RUNTIME,
)
  ? 'eve'
  : 'legacy';
const eveUrl = process.env.EVE_AGENT_URL ?? 'http://127.0.0.1:3002';
const root = fileURLToPath(new URL('..', import.meta.url));
const eveRoot = fileURLToPath(new URL('../apps/eve-agent/', import.meta.url));
const eveServerEntry = fileURLToPath(
  new URL('../apps/eve-agent/dist/server/index.mjs', import.meta.url),
);
const children = new Set<ChildProcess>();
let shuttingDown = false;

function start(command: string, args: string[], env = process.env) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', env });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

async function waitForEve() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${eveUrl}/eve/v1/health`, {
        signal: AbortSignal.timeout(1_500),
      });
      if (response.ok) return;
    } catch {
      // Eve may still be booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Eve agent did not become ready within 30 seconds');
}

function stopAll(signal: NodeJS.Signals = 'SIGTERM') {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill(signal);
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    stopAll(signal);
    process.exitCode = 0;
  });
}

if (requestedRuntime === 'eve' && runtime !== 'eve') {
  console.warn(
    'production-start: SALES_AGENT_RUNTIME=eve ignored because ALLOW_AGENTIC_SALES_RUNTIME=1 was not explicitly set; using direct one-call sales runtime',
  );
}

let eve: ChildProcess | null = null;
if (runtime === 'eve') {
  if (!process.env.EVE_AGENT_BASIC_PASSWORD) {
    throw new Error('EVE_AGENT_BASIC_PASSWORD is required when SALES_AGENT_RUNTIME=eve');
  }
  const eveTarget = new URL(eveUrl);
  const evePort = eveTarget.port || '3002';
  const eveHost = eveTarget.hostname || '127.0.0.1';
  eve = spawn(process.execPath, [eveServerEntry], {
    cwd: eveRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      HOST: eveHost,
      NITRO_HOST: eveHost,
      NITRO_PORT: evePort,
      PORT: evePort,
    },
  });
  children.add(eve);
  eve.once('exit', () => children.delete(eve!));
  await waitForEve();
  console.log('production-start: Eve agent ready');
}

const api =
  process.platform === 'win32'
    ? start(process.env.ComSpec ?? 'cmd.exe', [
        '/d',
        '/s',
        '/c',
        'pnpm --filter @pulso/api start:server',
      ])
    : start('pnpm', ['--filter', '@pulso/api', 'start:server']);
for (const child of [api, eve].filter((item): item is ChildProcess => item !== null)) {
  child.once('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error('production-start: child process exited', { code, signal });
    stopAll();
    process.exit(code ?? 1);
  });
}
