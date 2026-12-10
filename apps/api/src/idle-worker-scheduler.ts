/**
 * Idle recovery sweeps of every worker share one wall-clock slot. Neon suspends
 * the compute after 5 minutes without queries; sweeps on independent clocks
 * keep it awake all day and use up the Free compute quota (PM-20261110-981d91ea).
 *
 * The slot is three hours: a sweep only has to recover work missed by a restart
 * or a lost in-process signal, so three daily wakeups per worker are enough.
 */
export const IDLE_RECOVERY_SLOT_MS = 3 * 60 * 60_000;

/** Milliseconds until the next shared recovery slot (top of the 3-hour block). */
export function untilNextRecoverySlot(now = Date.now()) {
  return IDLE_RECOVERY_SLOT_MS - (now % IDLE_RECOVERY_SLOT_MS);
}

/**
 * Older timeline kept to one write per hour (connection state, 24h reminder).
 * Those are not idle sweeps: they must not follow the 3-hour idle slot.
 */
export const HOURLY_SLOT_MS = 60 * 60_000;

/** Milliseconds until the next top of the hour. */
export function untilNextHourSlot(now = Date.now()) {
  return HOURLY_SLOT_MS - (now % HOURLY_SLOT_MS);
}

/**
 * Runs a durable database worker only when there is work, with a bounded recovery
 * sweep so jobs survive restarts and missed in-process signals.
 *
 * wake() is an optimization, never the source of truth; rows in PostgreSQL are.
 */
export function createIdleWorkerScheduler(
  run: () => Promise<number>,
  onError: (error: unknown) => void,
  recoveryMs = 15 * 60_000,
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerDue = Infinity;
  let active = false;
  let queuedDue = Infinity;
  let consecutiveErrors = 0;

  function wake(delayMs = 0) {
    if (stopped) return;
    const due = Date.now() + Math.max(0, delayMs);
    if (active) {
      queuedDue = Math.min(queuedDue, due);
      return;
    }
    if (timer && due >= timerDue) return;
    if (timer) clearTimeout(timer);
    timerDue = due;
    timer = setTimeout(
      () => {
        timer = null;
        timerDue = Infinity;
        void tick();
      },
      Math.max(0, due - Date.now()),
    );
    timer.unref();
  }

  async function tick() {
    if (stopped || active) return;
    active = true;
    let delay = recoveryMs;
    try {
      delay = await run();
      consecutiveErrors = 0;
    } catch (error) {
      onError(error);
      consecutiveErrors += 1;
      delay = Math.min(recoveryMs, 10_000 * 2 ** Math.min(6, consecutiveErrors - 1));
    } finally {
      active = false;
      const queuedDelay = queuedDue === Infinity ? Infinity : Math.max(0, queuedDue - Date.now());
      queuedDue = Infinity;
      if (!stopped) wake(Math.min(delay, queuedDelay));
    }
  }

  wake();
  return {
    wake,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
