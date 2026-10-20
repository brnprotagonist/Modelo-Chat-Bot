import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIdleWorkerScheduler } from '../src/idle-worker-scheduler.js';

describe('durable idle worker scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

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
