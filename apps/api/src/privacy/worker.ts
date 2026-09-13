import type { createDatabase } from '@pulso/database';

type Database = ReturnType<typeof createDatabase>;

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

  const timer = setInterval(() => void tick(), 60 * 60 * 1_000);
  timer.unref();
  void tick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await activeTick;
    },
  };
}
