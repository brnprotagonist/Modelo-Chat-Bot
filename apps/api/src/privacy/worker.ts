import type { createDatabase } from '@pulso/database';
import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';

type Database = ReturnType<typeof createDatabase>;

/** Retenção e pedidos de privacidade: no boot e no horário comum dos workers ociosos. */
export function startDataLifecycleWorker(database: Database) {
  let stopped = false;
  let activeTick: Promise<void> | null = null;

  async function tick() {
    if (stopped || activeTick) return;
    activeTick = database
      .runDataLifecycle()
      .then(() => undefined)
      .catch(() => {
        console.error('data lifecycle worker failed');
      })
      .finally(() => {
        activeTick = null;
      });
    await activeTick;
  }

  const scheduler = createIdleWorkerScheduler(
    async () => {
      await tick();
      return untilNextRecoverySlot();
    },
    () => {},
  );

  return {
    async stop() {
      stopped = true;
      scheduler.stop();
      await activeTick;
    },
  };
}
