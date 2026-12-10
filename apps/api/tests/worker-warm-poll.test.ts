import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startOperationalAlertsWorker } from '../src/alerts/worker.js';
import { HOURLY_SLOT_MS, IDLE_RECOVERY_SLOT_MS } from '../src/idle-worker-scheduler.js';
import { MEDIA_RETENTION_WARM_POLL_MS, startMediaRetentionWorker } from '../src/media.js';
import { NOTIFICATION_WARM_POLL_MS, startNotificationWorker } from '../src/notifications/worker.js';

type NotificationDatabase = Parameters<typeof startNotificationWorker>[0];
type MediaDatabase = Parameters<typeof startMediaRetentionWorker>[0];

describe('warm polling of durable workers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('polls notifications every 2 s inside the warm window', async () => {
    expect(NOTIFICATION_WARM_POLL_MS).toBe(2_000);
    const nextNotificationWakeAt = vi.fn().mockResolvedValue(null);
    const worker = startNotificationWorker(
      {
        claimNotificationDispatches: vi.fn().mockResolvedValue([]),
        claimPushDispatches: vi.fn().mockResolvedValue([]),
        nextNotificationWakeAt,
      } as unknown as NotificationDatabase,
      {},
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(nextNotificationWakeAt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(NOTIFICATION_WARM_POLL_MS - 1);
    expect(nextNotificationWakeAt).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(nextNotificationWakeAt).toHaveBeenCalledTimes(2);
    await worker.stop();
  });

  it('polls media retention every 5 s inside the warm window', async () => {
    expect(MEDIA_RETENTION_WARM_POLL_MS).toBe(5_000);
    const listExpiredRawMedia = vi.fn().mockResolvedValue([]);
    const worker = startMediaRetentionWorker(
      { listExpiredRawMedia } as unknown as MediaDatabase,
      {} as Parameters<typeof startMediaRetentionWorker>[1],
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(listExpiredRawMedia).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MEDIA_RETENTION_WARM_POLL_MS - 1);
    expect(listExpiredRawMedia).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(listExpiredRawMedia).toHaveBeenCalledTimes(2);
    await worker.stop();
  });

  it('keeps operational alerts on the hourly slot, not the 3-hour idle slot', async () => {
    expect(HOURLY_SLOT_MS).toBe(60 * 60_000);
    expect(IDLE_RECOVERY_SLOT_MS).toBe(3 * 60 * 60_000);
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 23, 12)));
    const run = vi.fn(async () => ({ created: 0, emailed: 0 }));
    const worker = startOperationalAlertsWorker({ run });

    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(HOURLY_SLOT_MS - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    await worker.stop();
  });
});
