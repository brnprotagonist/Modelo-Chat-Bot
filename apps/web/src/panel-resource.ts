import { useCallback, useEffect, useRef } from 'react';
import { startAutoRefresh, type AutoRefresh } from './auto-refresh.js';

/** Everything a panel resource needs from the page, isolated so the core runs without a DOM. */
export type PanelVisibility = {
  isVisible: () => boolean;
  subscribe: (listener: () => void) => () => void;
};

export type PanelFailure = { message: string; clear?: boolean };

export type PanelResourceOptions<T> = {
  /** Data identity, read whenever it matters: `null` means the resource is inactive. */
  key: () => string | null;
  /** Fetches the data. Absent turns the resource into invalidate-only mode. */
  load?: (signal: AbortSignal) => Promise<T>;
  /** Extra pause condition for automatic runs (timer and wake). */
  canRun?: () => boolean;
  /** Interval between automatic runs; defaults to the panel's hourly refresh. */
  intervalMs?: number;
  /** Also wakes on `window.focus`, not only when the page becomes visible. */
  wakeOnFocus?: boolean;
  /** Calls `onClear` when the active key changes to another active key. */
  clearOnKeyChange?: boolean;
  classifyError?: (cause: unknown) => PanelFailure | null;
  onData?: (data: T) => void;
  /** `null` clears the error of the last run. */
  onError?: (message: string | null) => void;
  onClear?: () => void;
  onInvalidate?: () => void;
  onLoading?: (loading: boolean) => void;
  visibility?: PanelVisibility;
};

export type PanelResource = {
  start: () => void;
  stop: () => void;
  /** Runs for the current key, ignoring visibility and `canRun`; resolves `false` only on failure. */
  reload: () => Promise<boolean>;
  /** Marks the current data stale: the next timer tick refreshes it. */
  invalidate: () => void;
  isCurrent: () => boolean;
};

export type PanelResourceHandle = Pick<PanelResource, 'reload' | 'invalidate' | 'isCurrent'>;

const browserVisibility: PanelVisibility = {
  isVisible: () => document.visibilityState === 'visible',
  subscribe: (listener) => {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

type PendingRun = { force: boolean; waiters: ((ok: boolean) => void)[] };

/**
 * One resource per declared key: publishes only the run whose key is still current,
 * aborts on `stop()`, coalesces concurrent requests into one re-run and refreshes
 * on the auto-refresh interval while the page is visible.
 */
export function createPanelResource<T>(options: PanelResourceOptions<T>): PanelResource {
  const visibility = options.visibility ?? browserVisibility;
  const canRun = options.canRun ?? (() => true);
  let started = false;
  let running = false;
  let loading = false;
  let controller: AbortController | null = null;
  let publishedKey: string | null = null;
  let timer: AutoRefresh | null = null;
  let unsubscribe: (() => void) | null = null;
  let unwatchFocus: (() => void) | null = null;
  let pending: PendingRun | null = null;

  const currentKey = () => options.key();

  function setLoading(value: boolean) {
    if (loading === value) return;
    loading = value;
    options.onLoading?.(value);
  }

  function isCurrentKey(key: string, signal: AbortSignal) {
    return started && !signal.aborted && currentKey() === key;
  }

  async function execute(force: boolean): Promise<boolean> {
    if (!started) return true;
    const key = currentKey();
    if (key === null) return true;
    if (!force && (!visibility.isVisible() || !canRun())) return true;
    if (!options.load) {
      options.onInvalidate?.();
      return true;
    }
    running = true;
    const run = new AbortController();
    controller = run;
    // Loading means "this key has no data yet", so mutation reloads never flash a skeleton.
    setLoading(publishedKey !== key);
    let ok = true;
    try {
      const data = await options.load(run.signal);
      if (isCurrentKey(key, run.signal)) {
        publishedKey = key;
        options.onData?.(data);
        options.onError?.(null);
      }
    } catch (cause) {
      if (isCurrentKey(key, run.signal)) {
        ok = false;
        const failure = options.classifyError?.(cause) ?? null;
        if (failure?.clear) options.onClear?.();
        if (failure) options.onError?.(failure.message);
      }
    } finally {
      if (controller === run) controller = null;
      running = false;
      setLoading(false);
      const next = pending;
      pending = null;
      if (next) {
        const settle = (finished: boolean) => next.waiters.forEach((resolve) => resolve(finished));
        if (started) void execute(next.force).then(settle);
        else settle(true);
      }
    }
    return ok;
  }

  function request(force: boolean): Promise<boolean> {
    if (!started) return Promise.resolve(true);
    if (!running) return execute(force);
    if (!pending) pending = { force, waiters: [] };
    else pending.force = pending.force || force;
    const queue = pending;
    return new Promise((resolve) => queue.waiters.push(resolve));
  }

  return {
    start() {
      if (started || currentKey() === null) return;
      started = true;
      timer = startAutoRefresh(
        () => void request(false),
        options.intervalMs,
        options.visibility ?? browserVisibility,
        // O `wake` logo abaixo já busca ao voltar a ficar visível.
        false,
      );
      const wake = () => {
        if (!visibility.isVisible()) return;
        timer?.restart();
        void request(false);
      };
      unsubscribe = visibility.subscribe(wake);
      if (options.wakeOnFocus && typeof window !== 'undefined') {
        window.addEventListener('focus', wake);
        unwatchFocus = () => window.removeEventListener('focus', wake);
      }
      if (options.load) void request(true);
    },
    stop() {
      started = false;
      timer?.stop();
      timer = null;
      unsubscribe?.();
      unsubscribe = null;
      unwatchFocus?.();
      unwatchFocus = null;
      controller?.abort();
      controller = null;
      const queue = pending;
      pending = null;
      queue?.waiters.forEach((resolve) => resolve(true));
      setLoading(false);
    },
    reload: () => request(true),
    invalidate() {
      timer?.restart();
    },
    isCurrent: () => started && currentKey() !== null,
  };
}

/**
 * React adapter: the current key selects the resource lifetime, so a key change aborts
 * the previous run and starts the new one. Options are read through a ref to keep the
 * resource stable across renders.
 */
export function usePanelResource<T>(options: PanelResourceOptions<T>): PanelResourceHandle {
  const latest = useRef(options);
  latest.current = options;
  const key = options.key();
  const previousKey = useRef<string | null>(null);
  const resourceRef = useRef<PanelResource | null>(null);

  useEffect(() => {
    const previous = previousKey.current;
    previousKey.current = key;
    if (key === null) {
      resourceRef.current = null;
      return;
    }
    if (previous !== null && previous !== key && latest.current.clearOnKeyChange)
      latest.current.onClear?.();
    const resource = createPanelResource<T>({
      key: () => latest.current.key(),
      load: latest.current.load ? (signal) => latest.current.load!(signal) : undefined,
      canRun: () => latest.current.canRun?.() ?? true,
      intervalMs: latest.current.intervalMs,
      wakeOnFocus: latest.current.wakeOnFocus,
      classifyError: (cause) => latest.current.classifyError?.(cause) ?? null,
      onData: (data) => latest.current.onData?.(data),
      onError: (message) => latest.current.onError?.(message),
      onClear: () => latest.current.onClear?.(),
      onInvalidate: () => latest.current.onInvalidate?.(),
      onLoading: (loading) => latest.current.onLoading?.(loading),
      visibility: latest.current.visibility,
    });
    resourceRef.current = resource;
    resource.start();
    return () => {
      resource.stop();
      if (resourceRef.current === resource) resourceRef.current = null;
    };
  }, [key]);

  const reload = useCallback(() => resourceRef.current?.reload() ?? Promise.resolve(true), []);
  const invalidate = useCallback(() => resourceRef.current?.invalidate(), []);
  const isCurrent = useCallback(() => resourceRef.current?.isCurrent() ?? false, []);
  return { reload, invalidate, isCurrent };
}
