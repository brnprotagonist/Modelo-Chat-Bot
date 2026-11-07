import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runMeteredAiCall } from '../src/ai-usage.js';
import { simulateAssistant } from '../src/assistant-simulation.js';

afterEach(() => vi.useRealTimers());

describe('consultation dispatch deadline', () => {
  it('does not dispatch a slow reservation after the simulation has timed out', async () => {
    vi.useFakeTimers();
    let release!: (value: { status: 'reserved'; id: ReturnType<typeof randomUUID> }) => void;
    const reservation = new Promise<{ status: 'reserved'; id: ReturnType<typeof randomUUID> }>(
      (resolve) => {
        release = resolve;
      },
    );
    const database = {
      reserveAiCall: vi.fn(() => reservation),
      startAiCall: vi.fn(async () => true),
      cancelAiCall: vi.fn(async () => true),
      finishAiCall: vi.fn(async () => true),
    };
    const abort = new AbortController();
    const provider = vi.fn(async () => ({ reply_parts: ['Consulta iniciada tarde demais.'] }));
    const outcome = simulateAssistant({
      tenant: { id: 'a3050000-0000-4000-8000-000000000001', name: 'Teste' },
      draft: {
        assistantName: 'Lia',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Coletar necessidade.',
        revision: 1,
      },
      playbook: null,
      messages: [{ role: 'user', content: 'Olá.' }],
      onTimeout: () => abort.abort(),
      decider: {
        decide: () =>
          runMeteredAiCall({
            database,
            tenantId: 'a3050000-0000-4000-8000-000000000001',
            source: 'SIMULATION',
            model: 'fake',
            signal: abort.signal,
            run: provider,
          }),
      },
    }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await outcome).message).toBe('simulation_timeout');
    expect(provider).not.toHaveBeenCalled();
    release({ status: 'reserved', id: randomUUID() });
    await vi.advanceTimersByTimeAsync(0);
    expect(provider).not.toHaveBeenCalled();
    expect(database.cancelAiCall).toHaveBeenCalledOnce();
    expect(database.startAiCall).not.toHaveBeenCalled();
  });

  it('checks cancellation again after the persisted start and retains that attempt as failed', async () => {
    const abort = new AbortController();
    const startedId = randomUUID();
    const database = {
      reserveAiCall: vi.fn(async () => ({ status: 'reserved' as const, id: startedId })),
      startAiCall: vi.fn(async () => {
        abort.abort();
        return true;
      }),
      cancelAiCall: vi.fn(async () => false),
      finishAiCall: vi.fn(async () => true),
    };
    const provider = vi.fn(async () => 'too late');
    await expect(
      runMeteredAiCall({
        database,
        tenantId: 'a3050000-0000-4000-8000-000000000001',
        source: 'SIMULATION',
        model: 'fake',
        signal: abort.signal,
        run: provider,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(provider).not.toHaveBeenCalled();
    expect(database.cancelAiCall).not.toHaveBeenCalled();
    expect(database.finishAiCall).toHaveBeenCalledWith(
      expect.any(String),
      startedId,
      'FAILED',
      null,
    );
  });
});
