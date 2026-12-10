import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PANEL_AUTO_REFRESH_MS,
  startAutoRefresh,
  type AutoRefreshVisibility,
} from '../src/auto-refresh.js';

function createVisibility() {
  let visible = true;
  const listeners = new Set<() => void>();
  const visibility: AutoRefreshVisibility = {
    isVisible: () => visible,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    visibility,
    setVisible(value: boolean) {
      visible = value;
      listeners.forEach((listener) => listener());
    },
  };
}

describe('startAutoRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses a 60-minute interval instead of short polling', () => {
    expect(PANEL_AUTO_REFRESH_MS).toBe(60 * 60_000);
  });

  it('does not refresh before 60 minutes and repeats afterwards', async () => {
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

  it('makes no request while the tab is hidden and refreshes once when it becomes visible', async () => {
    const run = vi.fn();
    const page = createVisibility();
    const autoRefresh = startAutoRefresh(run, undefined, page.visibility);

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS - 1);
    expect(run).not.toHaveBeenCalled();

    page.setVisible(false);
    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS * 3);
    expect(run).not.toHaveBeenCalled();

    page.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS);
    expect(run).toHaveBeenCalledTimes(2);

    autoRefresh.stop();
  });

  it('waits for the remaining interval when the tab returns early', async () => {
    const run = vi.fn();
    const page = createVisibility();
    const autoRefresh = startAutoRefresh(run, undefined, page.visibility);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    page.setVisible(false);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    page.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(45 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);

    autoRefresh.stop();
  });
});
