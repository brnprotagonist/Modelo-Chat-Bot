import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiUsageLimitError, beginMeteredAiCall, runMeteredAiCall } from '../src/ai-usage.js';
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

describe('consulta iniciada antes do despacho', () => {
  const call = {
    tenantId: 'a3050000-0000-4000-8000-000000000002',
    source: 'SALES' as const,
    model: 'fake',
  };

  function usageDatabase(finishAiCall: (...args: unknown[]) => Promise<boolean>) {
    return {
      reserveAiCall: vi.fn(),
      startAiCall: vi.fn(),
      cancelAiCall: vi.fn(),
      finishAiCall: vi.fn(finishAiCall),
    };
  }

  function begun(
    result: { status: 'started'; id: ReturnType<typeof randomUUID> } | { status: 'limit' },
  ) {
    const store = {
      beginAiCall: vi.fn(async () => result),
      abandonAiCall: vi.fn(async () => true),
    };
    return { store, handle: beginMeteredAiCall(store, call) };
  }

  it('devolve a resposta sem esperar a gravação do fim, que fica com quem chamou', async () => {
    const id = randomUUID();
    let finish!: (recorded: boolean) => void;
    const database = usageDatabase(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const { store, handle } = begun({ status: 'started', id });
    let recording: Promise<void> | undefined;
    const usage = { inputTokens: 3, outputTokens: 2, costMicroUsd: 10, providerCalls: 1 };

    const result = await runMeteredAiCall({
      database,
      ...call,
      begun: handle,
      deferRecording: (record) => {
        recording = record;
      },
      run: async (reportUsage) => {
        reportUsage(usage);
        return 'resposta';
      },
    });

    expect(result).toBe('resposta');
    expect(store.beginAiCall).toHaveBeenCalledOnce();
    expect(database.reserveAiCall).not.toHaveBeenCalled();
    expect(database.startAiCall).not.toHaveBeenCalled();
    expect(database.finishAiCall).toHaveBeenCalledWith(call.tenantId, id, 'SUCCEEDED', usage);
    let recorded = false;
    void recording!.then(() => {
      recorded = true;
    });
    await Promise.resolve();
    expect(recorded).toBe(false);
    finish(true);
    await recording;
    expect(recorded).toBe(true);
    expect(store.abandonAiCall).not.toHaveBeenCalled();
  });

  it('repete a gravação que falhou e acusa o conflito sem repetir', async () => {
    let attempts = 0;
    const flaky = usageDatabase(async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('conexão perdida');
      return true;
    });
    const recordings: Promise<void>[] = [];
    await runMeteredAiCall({
      database: flaky,
      ...call,
      begun: begun({ status: 'started', id: randomUUID() }).handle,
      deferRecording: (record) => recordings.push(record),
      run: async () => 'ok',
    });
    await expect(recordings[0]).resolves.toBeUndefined();
    expect(flaky.finishAiCall).toHaveBeenCalledTimes(3);

    const conflicting = usageDatabase(async () => false);
    await runMeteredAiCall({
      database: conflicting,
      ...call,
      begun: begun({ status: 'started', id: randomUUID() }).handle,
      deferRecording: (record) => recordings.push(record),
      run: async () => 'ok',
    });
    await expect(recordings[1]).rejects.toThrow('ai_usage_recording_conflict');
    expect(conflicting.finishAiCall).toHaveBeenCalledOnce();
  });

  it('para no limite sem chamar o provedor', async () => {
    const provider = vi.fn(async () => 'nunca');
    await expect(
      runMeteredAiCall({
        database: usageDatabase(async () => true),
        ...call,
        begun: begun({ status: 'limit' }).handle,
        run: provider,
      }),
    ).rejects.toBeInstanceOf(AiUsageLimitError);
    expect(provider).not.toHaveBeenCalled();
  });

  it('abandona só a consulta que chegou a iniciar', async () => {
    const id = randomUUID();
    const started = begun({ status: 'started', id });
    await started.handle.abandon();
    expect(started.store.abandonAiCall).toHaveBeenCalledWith(call.tenantId, id);

    const limited = begun({ status: 'limit' });
    await limited.handle.abandon();
    expect(limited.store.abandonAiCall).not.toHaveBeenCalled();

    const failing = {
      beginAiCall: vi.fn(async () => {
        throw new Error('banco indisponível');
      }),
      abandonAiCall: vi.fn(async () => true),
    };
    await expect(beginMeteredAiCall(failing, call).abandon()).resolves.toBeUndefined();
    expect(failing.abandonAiCall).not.toHaveBeenCalled();
  });
});
