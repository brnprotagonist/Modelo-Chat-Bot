import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPanelRefreshScheduler,
  notifyPanelActivity,
  PANEL_ACTIVE_POLL_MS,
  PANEL_IDLE_RECOVERY_MS,
  PANEL_IDLE_SUSPEND_AFTER_MS,
} from '../src/panel-refresh.js';

describe('panel refresh idle scheduler', () => {
  const schedulers: Array<{ stop: () => void }> = [];

  function track(scheduler: { stop: () => void }) {
    schedulers.push(scheduler);
    return scheduler;
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    while (schedulers.length > 0) schedulers.pop()!.stop();
    vi.useRealTimers();
  });

  it('keeps the 3s cadence during activity and suspends to an aligned 15-minute recovery when idle', async () => {
    const refresh = vi.fn();
    track(createPanelRefreshScheduler(refresh, { isVisible: () => true }));

    // Active phase: one refresh every 3 seconds while activity keeps arriving.
    for (let step = 1; step <= 10; step += 1) {
      await vi.advanceTimersByTimeAsync(PANEL_ACTIVE_POLL_MS);
      expect(refresh).toHaveBeenCalledTimes(step);
      notifyPanelActivity('interaction');
    }

    // Idle phase: the last activity was at 30s; the 3s cadence keeps running
    // only until the idle window closes at 150s, then polling stops.
    await vi.advanceTimersByTimeAsync(PANEL_IDLE_SUSPEND_AFTER_MS);
    expect(refresh).toHaveBeenCalledTimes(50);

    // No 60s-style background poll: nothing happens until the recovery grid.
    const toRecovery = PANEL_IDLE_RECOVERY_MS - 150_000;
    await vi.advanceTimersByTimeAsync(toRecovery - 1);
    expect(refresh).toHaveBeenCalledTimes(50);
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(51);

    // The next recovery sweep is exactly one grid later.
    await vi.advanceTimersByTimeAsync(PANEL_IDLE_RECOVERY_MS - 1);
    expect(refresh).toHaveBeenCalledTimes(51);
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(52);
  });

  it('wakes immediately on interaction after suspension and resumes the active cadence', async () => {
    const refresh = vi.fn();
    track(createPanelRefreshScheduler(refresh, { isVisible: () => true }));

    // Reach the suspended phase: ticks stop at t=120s.
    await vi.advanceTimersByTimeAsync(PANEL_IDLE_SUSPEND_AFTER_MS);
    expect(refresh).toHaveBeenCalledTimes(40);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(refresh).toHaveBeenCalledTimes(40);

    notifyPanelActivity('interaction');
    expect(refresh).toHaveBeenCalledTimes(41);
    await vi.advanceTimersByTimeAsync(PANEL_ACTIVE_POLL_MS);
    expect(refresh).toHaveBeenCalledTimes(42);
  });

  it('refreshes immediately when the tab becomes visible again', async () => {
    const refresh = vi.fn();
    track(createPanelRefreshScheduler(refresh, { isVisible: () => true }));

    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).not.toHaveBeenCalled();
    notifyPanelActivity('reactivation');
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PANEL_ACTIVE_POLL_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('does not fetch while the tab is hidden and only resumes on reactivation', async () => {
    let visible = false;
    const refresh = vi.fn();
    track(createPanelRefreshScheduler(refresh, { isVisible: () => visible }));

    await vi.advanceTimersByTimeAsync(PANEL_IDLE_RECOVERY_MS - 1);
    expect(refresh).not.toHaveBeenCalled();

    visible = true;
    notifyPanelActivity('reactivation');
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PANEL_ACTIVE_POLL_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('aligns multiple suspended schedulers into one recovery wake group', async () => {
    const first = vi.fn();
    const second = vi.fn();
    track(createPanelRefreshScheduler(first, { isVisible: () => true }));
    track(createPanelRefreshScheduler(second, { isVisible: () => true }));

    await vi.advanceTimersByTimeAsync(PANEL_IDLE_SUSPEND_AFTER_MS);
    expect(first).toHaveBeenCalledTimes(40);
    expect(second).toHaveBeenCalledTimes(40);

    await vi.advanceTimersByTimeAsync(PANEL_IDLE_RECOVERY_MS - PANEL_IDLE_SUSPEND_AFTER_MS);
    expect(first).toHaveBeenCalledTimes(41);
    expect(second).toHaveBeenCalledTimes(41);
  });

  it('stops refreshing and ignores activity after stop', async () => {
    const refresh = vi.fn();
    const scheduler = createPanelRefreshScheduler(refresh, { isVisible: () => true });

    await vi.advanceTimersByTimeAsync(PANEL_ACTIVE_POLL_MS);
    expect(refresh).toHaveBeenCalledTimes(1);

    scheduler.stop();
    await vi.advanceTimersByTimeAsync(PANEL_IDLE_RECOVERY_MS * 2);
    notifyPanelActivity('interaction');
    notifyPanelActivity('reactivation');
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
