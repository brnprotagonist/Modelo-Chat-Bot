import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PANEL_AUTO_REFRESH_MS, startAutoRefresh } from '../src/auto-refresh.js';

describe('startAutoRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses a 15-minute interval instead of short polling', () => {
    expect(PANEL_AUTO_REFRESH_MS).toBe(900_000);
  });

  it('does not refresh before 15 minutes and repeats afterwards', async () => {
    const run = vi.fn();
    const autoRefresh = startAutoRefresh(run);

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS - 1);
    expect(run).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS);
    expect(run).toHaveBeenCalledTimes(2);

    autoRefresh.stop();
  });

  it('restart postpones the refresh and stop cancels it', async () => {
    const run = vi.fn();
    const autoRefresh = startAutoRefresh(run);

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS - 1);
    autoRefresh.restart();
    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS - 1);
    expect(run).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);

    autoRefresh.stop();
    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
