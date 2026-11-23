import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';
import type { OperationalAlertsLogger, OperationalAlertsService } from './service.js';

/** Alertas de conexão, limites e reserva: no boot e no horário comum dos workers ociosos. */
export function startOperationalAlertsWorker(
  service: Pick<OperationalAlertsService, 'run'>,
  logger?: OperationalAlertsLogger,
  intervalMs?: number,
) {
  let stopped = false;
  const scheduler = createIdleWorkerScheduler(
    async () => {
      if (stopped) return intervalMs ?? untilNextRecoverySlot();
      await service.run();
      return intervalMs ?? untilNextRecoverySlot();
    },
    (error) => {
      logger?.error(
        {
          event: 'operational_alerts_failed',
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'operational alerts failed',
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
