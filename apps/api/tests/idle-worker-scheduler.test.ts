import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createIdleWorkerScheduler,
  IDLE_RECOVERY_SLOT_MS,
  untilNextRecoverySlot,
} from '../src/idle-worker-scheduler.js';

describe('durable idle worker scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('aligns idle sweeps of every worker to the shared 3-hour slot', () => {
    const slot = Date.UTC(2026, 10, 23, 12);
    expect(IDLE_RECOVERY_SLOT_MS).toBe(3 * 60 * 60_000);
    expect(untilNextRecoverySlot(slot + 7 * 60_000)).toBe(173 * 60_000);
    expect(untilNextRecoverySlot(slot + 179 * 60_000)).toBe(60_000);
    expect(untilNextRecoverySlot(slot)).toBe(3 * 60 * 60_000);
    // Workers que acordam em momentos diferentes caem no mesmo horário.
    expect(slot + 7 * 60_000 + untilNextRecoverySlot(slot + 7 * 60_000)).toBe(
      slot + 41 * 60_000 + untilNextRecoverySlot(slot + 41 * 60_000),
    );
  });

  it('does not poll constantly while idle and runs a recovery sweep', async () => {
    const run = vi.fn(async () => 15 * 60_000);
    const scheduler = createIdleWorkerScheduler(run, () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it('wakes immediately while the idle slot is hours away', async () => {
    const run = vi.fn(async () => 3 * 60 * 60_000);
    const scheduler = createIdleWorkerScheduler(run, () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it('wakes after webhook commit and honors the 1.2s burst window', async () => {
    const run = vi.fn(async () => 15 * 60_000);
    const scheduler = createIdleWorkerScheduler(run, () => {});
    await vi.advanceTimersByTimeAsync(0);
    scheduler.wake(1_250);
    await vi.advanceTimersByTimeAsync(1_249);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it('does not lose an incoming wake while a previous task is active', async () => {
    let release: () => void = () => {};
    const run = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<number>((resolve) => {
            release = () => resolve(15 * 60_000);
          }),
      )
      .mockResolvedValue(15 * 60_000);
    const scheduler = createIdleWorkerScheduler(run, () => {});
    await vi.advanceTimersByTimeAsync(0);
    scheduler.wake();
    scheduler.wake();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it('backs off on DB failures and stops without future queries', async () => {
    const onError = vi.fn();
    const run = vi.fn(async () => {
      throw new Error('database quota exceeded');
    });
    const scheduler = createIdleWorkerScheduler(run, onError);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(2);
  });
});
