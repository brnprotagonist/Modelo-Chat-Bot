import type { createDatabase, NotificationDispatch } from '@pulso/database';
import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';

type Database = ReturnType<typeof createDatabase>;

export type NotificationExternalAdapter = {
  send(input: Omit<NotificationDispatch, 'attemptId' | 'reasonCode'>): Promise<void>;
};

export function startNotificationWorker(database: Database, adapter: NotificationExternalAdapter) {
  let stopped = false;
  let activeTick: Promise<void> | null = null;

  async function tick() {
    if (activeTick || stopped) return;
    activeTick = (async () => {
      const dispatches = await database.claimNotificationDispatches();
      for (const dispatch of dispatches) {
        try {
          await adapter.send({
            recipientAuthSubject: dispatch.recipientAuthSubject,
            tenantId: dispatch.tenantId,
            kind: dispatch.kind,
            pendencyId: dispatch.pendencyId,
            targetId: dispatch.targetId,
            conversationId: dispatch.conversationId,
            attemptNumber: dispatch.attemptNumber,
          });
          await database.completeNotificationAttempt(dispatch.attemptId, 'SENT', null);
        } catch (error) {
          await database.completeNotificationAttempt(
            dispatch.attemptId,
            'FAILED',
            error instanceof Error ? error.message : 'external notification failed',
          );
        }
      }
    })()
      .catch((error: unknown) => {
        console.error(
          'notification worker tick failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      })
      .finally(() => {
        activeTick = null;
      });
    await activeTick;
  }

  let warmUntil = Date.now() + 60_000;
  const scheduler = createIdleWorkerScheduler(
    async () => {
      await tick();
      const next = await database.nextNotificationWakeAt();
      const dueIn = next ? Math.max(250, next.getTime() - Date.now() + 50) : Infinity;
      return Math.min(dueIn, Date.now() < warmUntil ? 250 : untilNextRecoverySlot());
    },
    (error) => {
      console.error(
        'notification worker schedule failed:',
        error instanceof Error ? error.message : 'unknown error',
      );
    },
  );

  return {
    wake(delayMs = 0) {
      warmUntil = Date.now() + 60_000;
      scheduler.wake(delayMs);
    },
    async stop() {
      stopped = true;
      scheduler.stop();
      await activeTick;
    },
  };
}
