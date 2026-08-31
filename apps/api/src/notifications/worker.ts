import type { createDatabase, NotificationDispatch } from '@pulso/database';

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

  const timer = setInterval(() => void tick(), 1_000);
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
