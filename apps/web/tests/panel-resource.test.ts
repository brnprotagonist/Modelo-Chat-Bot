import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANEL_AUTO_REFRESH_MS } from '../src/auto-refresh.js';
import { createPanelResource, type PanelVisibility } from '../src/panel-resource.js';

function createVisibility() {
  let visible = true;
  const listeners = new Set<() => void>();
  const visibility: PanelVisibility = {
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('createPanelResource', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts the in-flight run and never publishes it after stop', async () => {
    const gate = deferred<string>();
    const signals: AbortSignal[] = [];
    const onData = vi.fn();
    const resource = createPanelResource<string>({
      key: () => 'A',
      load: (signal) => {
        signals.push(signal);
        return gate.promise;
      },
      onData,
      visibility: createVisibility().visibility,
    });

    resource.start();
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(false);

    resource.stop();
    expect(signals[0]!.aborted).toBe(true);
    gate.resolve('A');
    await flush();
    expect(onData).not.toHaveBeenCalled();
  });

  it('publishes only the run whose key is still current', async () => {
    let key = 'A';
    const gate = deferred<string>();
    const loads: string[] = [];
    const onData = vi.fn();
    const resource = createPanelResource<string>({
      key: () => key,
      load: () => {
        loads.push(key);
        return loads.length === 1 ? gate.promise : Promise.resolve('loaded for B');
      },
      onData,
      visibility: createVisibility().visibility,
    });

    resource.start();
    expect(loads).toEqual(['A']);
    key = 'B';
    gate.resolve('ran while A was current');
    await flush();
    expect(onData).not.toHaveBeenCalled();

    await expect(resource.reload()).resolves.toBe(true);
    expect(loads).toEqual(['A', 'B']);
    expect(onData).toHaveBeenCalledWith('loaded for B');
    resource.stop();
  });

  it('reloads after a mutation and coalesces concurrent requests into one re-run', async () => {
    const gates: ReturnType<typeof deferred<string>>[] = [];
    const onData = vi.fn();
    const loading: boolean[] = [];
    const resource = createPanelResource<string>({
      key: () => 'A',
      load: () => {
        const gate = deferred<string>();
        gates.push(gate);
        return gate.promise;
      },
      onData,
      onLoading: (value) => loading.push(value),
      visibility: createVisibility().visibility,
    });

    resource.start();
    expect(gates).toHaveLength(1);
    expect(loading).toEqual([true]);

    const first = resource.reload();
    const second = resource.reload();
    gates[0]!.resolve('initial');
    await flush();
    expect(gates).toHaveLength(2);
    gates[1]!.resolve('after mutation');
    await flush();
    expect(gates).toHaveLength(2);
    expect(onData).toHaveBeenLastCalledWith('after mutation');
    // The mutation reload keeps the published data on screen: no second loading state.
    expect(loading).toEqual([true, false]);
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    resource.stop();
  });

  it('refreshes 15 minutes after the previous run, only while visible', async () => {
    vi.useFakeTimers();
    const page = createVisibility();
    const load = vi.fn(async () => 'value');
    const resource = createPanelResource<string>({
      key: () => 'A',
      load,
      onData: () => {},
      visibility: page.visibility,
    });

    resource.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);

    page.setVisible(false);
    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS);
    expect(load).toHaveBeenCalledTimes(1);

    page.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS);
    expect(load).toHaveBeenCalledTimes(3);
    resource.stop();
  });

  it('uses the interval given by the resource', async () => {
    vi.useFakeTimers();
    const page = createVisibility();
    const load = vi.fn(async () => 'value');
    const resource = createPanelResource<string>({
      key: () => 'A',
      load,
      onData: () => {},
      intervalMs: 60_000,
      visibility: page.visibility,
    });

    resource.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    resource.stop();
  });

  it('keeps data on failure and clears through the next successful run', async () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const onClear = vi.fn();
    const loading: boolean[] = [];
    let attempt = 0;
    const resource = createPanelResource<string>({
      key: () => 'A',
      load: async () => {
        attempt += 1;
        if (attempt === 1) throw Object.assign(new Error('forbidden'), { status: 403 });
        return 'value';
      },
      classifyError: (cause) => ({
        message: 'Não foi possível carregar.',
        clear: (cause as { status?: number }).status === 403,
      }),
      onData,
      onError,
      onClear,
      onLoading: (value) => loading.push(value),
      visibility: createVisibility().visibility,
    });

    resource.start();
    await flush();
    expect(onData).not.toHaveBeenCalled();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenLastCalledWith('Não foi possível carregar.');
    // A run that published nothing leaves the loading state behind.
    expect(loading).toEqual([true, false]);

    await expect(resource.reload()).resolves.toBe(true);
    expect(onData).toHaveBeenCalledWith('value');
    expect(onError).toHaveBeenLastCalledWith(null);
    expect(loading).toEqual([true, false, true, false]);
    resource.stop();
  });

  it('invalidates without fetching and never notifies on start', async () => {
    vi.useFakeTimers();
    const page = createVisibility();
    const onInvalidate = vi.fn();
    const resource = createPanelResource<never>({
      key: () => 'crm',
      canRun: () => true,
      onInvalidate,
      visibility: page.visibility,
    });

    resource.start();
    expect(onInvalidate).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS);
    expect(onInvalidate).toHaveBeenCalledTimes(1);

    page.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(onInvalidate).toHaveBeenCalledTimes(2);

    const paused = createPanelResource<never>({
      key: () => 'crm',
      canRun: () => false,
      onInvalidate,
      visibility: page.visibility,
    });
    paused.start();
    await vi.advanceTimersByTimeAsync(PANEL_AUTO_REFRESH_MS);
    expect(onInvalidate).toHaveBeenCalledTimes(3);
    resource.stop();
    paused.stop();
  });
});
