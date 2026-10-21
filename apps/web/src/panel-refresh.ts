/**
 * Panel refresh scheduling with idle suspension (Issue #258).
 *
 * While an operator interacts with a visible panel, refreshes keep the existing
 * responsive 3-second cadence. After a bounded idle window with no interaction,
 * tab reactivation or mutation, scheduled polling stops so Neon can scale to
 * zero instead of being kept awake by an open dashboard. A recovery sweep aligned
 * to a fixed 15-minute grid (the same cadence as the durable API workers) is the
 * safe fallback; any interaction, mutation or tab reactivation refreshes
 * immediately and restores the active cadence.
 */

export const PANEL_ACTIVE_POLL_MS = 3_000;
export const PANEL_IDLE_SUSPEND_AFTER_MS = 120_000;
export const PANEL_IDLE_RECOVERY_MS = 15 * 60_000;

export type PanelActivityKind = 'interaction' | 'reactivation';

type PanelActivityListener = (kind: PanelActivityKind) => void;

const activityListeners = new Set<PanelActivityListener>();

/**
 * Signals operator activity for every mounted panel refresh scheduler.
 * `interaction` extends the active window (and wakes suspended schedulers);
 * `reactivation` refreshes immediately, e.g. when a tab becomes visible again.
 */
export function notifyPanelActivity(kind: PanelActivityKind = 'interaction'): void {
  for (const listener of [...activityListeners]) listener(kind);
}

export function createPanelRefreshScheduler(
  refresh: () => void,
  options: {
    activePollMs?: number;
    idleSuspendAfterMs?: number;
    idleRecoveryMs?: number;
    isVisible?: () => boolean;
  } = {},
) {
  const activePollMs = options.activePollMs ?? PANEL_ACTIVE_POLL_MS;
  const idleSuspendAfterMs = options.idleSuspendAfterMs ?? PANEL_IDLE_SUSPEND_AFTER_MS;
  const idleRecoveryMs = options.idleRecoveryMs ?? PANEL_IDLE_RECOVERY_MS;
  const isVisible = options.isVisible ?? (() => document.visibilityState === 'visible');

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastActivityAt = Date.now();
  let suspended = false;

  function nextDelay() {
    if (!isVisible() || Date.now() - lastActivityAt >= idleSuspendAfterMs) {
      suspended = true;
      // Align every suspended scheduler to the same recovery grid so all open
      // panels wake the database as one group, like the durable workers.
      return idleRecoveryMs - (Date.now() % idleRecoveryMs);
    }
    suspended = false;
    return activePollMs;
  }

  function schedule() {
    if (stopped) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(tick, nextDelay());
  }

  function tick() {
    timer = null;
    if (stopped) return;
    if (isVisible()) refresh();
    schedule();
  }

  function wake() {
    if (stopped) return;
    lastActivityAt = Date.now();
    suspended = false;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (isVisible()) refresh();
    schedule();
  }

  function handleActivity(kind: PanelActivityKind) {
    if (stopped) return;
    if (kind === 'reactivation' || suspended) {
      wake();
      return;
    }
    lastActivityAt = Date.now();
  }

  activityListeners.add(handleActivity);
  schedule();

  return {
    wake,
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      activityListeners.delete(handleActivity);
    },
  };
}
