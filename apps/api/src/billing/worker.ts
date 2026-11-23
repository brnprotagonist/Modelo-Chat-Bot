import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';
import type { BillingService } from './service.js';

export type BillingWorkerLogger = {
  error(bindings: Record<string, unknown>, message?: string): void;
};

/**
 * Regras de tempo da assinatura: roda periodicamente e no boot. O relógio
 * vem da BillingService injetada, então os testes controlam a data.
 */
export function startBillingLifecycleWorker(
  service: Pick<BillingService, 'runLifecycle'>,
  logger?: BillingWorkerLogger,
  intervalMs?: number,
) {
  let stopped = false;
  const scheduler = createIdleWorkerScheduler(
    async () => {
      if (stopped) return intervalMs ?? untilNextRecoverySlot();
      await service.runLifecycle();
      return intervalMs ?? untilNextRecoverySlot();
    },
    (error) => {
      logger?.error(
        {
          event: 'billing_lifecycle_failed',
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'billing lifecycle failed',
      );
    },
  );
  return {
    wake: () => scheduler.wake(),
    async stop() {
      stopped = true;
      scheduler.stop();
    },
  };
}
