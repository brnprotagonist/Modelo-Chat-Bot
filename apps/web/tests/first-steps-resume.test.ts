import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  consumePersistedFirstStepsReopen,
  firstStepsIncomplete,
  getLoadedFirstStepsProgress,
  persistFirstStepsReopen,
  promiseWithTimeout,
  subscribeFirstSteps,
} from '../src/first-steps.js';

type Progress = Parameters<typeof firstStepsIncomplete>[0] extends infer P ? NonNullable<P> : never;

const facts: Progress['facts'] = {
  assistantExplained: true,
  assistantPublished: false,
  questionsTested: 0,
  simulatorTested: false,
  subscriptionActive: false,
  subscriptionAllowsAi: true,
  whatsappConnected: false,
  aiEnabled: false,
  firstConversation: false,
};

function progress(next: Partial<Progress['facts']>): Progress {
  return { selfService: true, step: 'test', billingEnabled: false, facts: { ...facts, ...next } };
}

const storage = new Map<string, string>();
const sessionStorageStub = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
};

afterEach(() => {
  vi.useRealTimers();
  storage.clear();
  vi.unstubAllGlobals();
});

describe('resumir o login sem travar', () => {
  it('devolve null quando a leitura não termina no prazo', async () => {
    vi.useFakeTimers();
    const pending = promiseWithTimeout(new Promise<string>(() => {}), 3000);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toBeNull();
  });

  it('devolve o valor quando a leitura termina antes do prazo', async () => {
    await expect(promiseWithTimeout(Promise.resolve('ok'), 3000)).resolves.toBe('ok');
  });
});

describe('reabrir Primeiros passos depois de recarregar', () => {
  it('persiste o pedido e consome uma única vez', () => {
    vi.stubGlobal('sessionStorage', sessionStorageStub);
    expect(consumePersistedFirstStepsReopen()).toBe(false);
    persistFirstStepsReopen();
    expect(consumePersistedFirstStepsReopen()).toBe(true);
    expect(consumePersistedFirstStepsReopen()).toBe(false);
  });
});

describe('progresso já carregado do painel', () => {
  it('diz se a lista ainda está incompleta sem nova leitura', () => {
    expect(firstStepsIncomplete(progress({}))).toBe(true);
    expect(
      firstStepsIncomplete(
        progress({
          assistantPublished: true,
          questionsTested: 3,
          whatsappConnected: true,
          aiEnabled: true,
          firstConversation: true,
        }),
      ),
    ).toBe(false);
    expect(firstStepsIncomplete(null)).toBe(false);
    expect(firstStepsIncomplete({ ...progress({}), selfService: false })).toBe(false);
  });

  it('começa sem progresso carregado', () => {
    expect(getLoadedFirstStepsProgress()).toBeNull();
  });
});

describe('sonda dos Primeiros passos com a aba oculta', () => {
  it('não arma intervalo com a aba oculta e limpa o intervalo ao ocultar', async () => {
    const listeners = new Map<string, () => void>();
    const setIntervalSpy = vi.fn(() => 123);
    const clearIntervalSpy = vi.fn();
    vi.stubGlobal('sessionStorage', sessionStorageStub);
    vi.stubGlobal('window', {
      location: { hash: '', pathname: '/' },
      setInterval: setIntervalSpy,
      clearInterval: clearIntervalSpy,
      setTimeout: (fn: () => void) => setTimeout(fn, 0),
      clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('document', {
      visibilityState: 'hidden',
      addEventListener: vi.fn((event: string, fn: () => void) => listeners.set(event, fn)),
      removeEventListener: vi.fn(),
    });

    const unsubscribe = subscribeFirstSteps(() => {});
    expect(setIntervalSpy).not.toHaveBeenCalled();

    const onVisibility = listeners.get('visibilitychange');
    expect(onVisibility).toBeTypeOf('function');
    (globalThis.document as { visibilityState: string }).visibilityState = 'visible';
    onVisibility?.();
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    (globalThis.document as { visibilityState: string }).visibilityState = 'hidden';
    onVisibility?.();
    expect(clearIntervalSpy).toHaveBeenCalledWith(123);

    unsubscribe();
    await Promise.resolve();
  });
});
