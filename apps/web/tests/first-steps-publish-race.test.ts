import { afterEach, describe, expect, it, vi } from 'vitest';

type Progress = {
  selfService: boolean;
  step: string;
  billingEnabled: boolean;
  facts: {
    assistantExplained: boolean;
    assistantPublished: boolean;
    questionsTested: number;
    simulatorTested: boolean;
    subscriptionActive: boolean;
    subscriptionAllowsAi: boolean;
    whatsappConnected: boolean;
    aiEnabled: boolean;
    firstConversation: boolean;
  };
};

function progress(next: Partial<Progress['facts']>): Progress {
  return {
    selfService: true,
    step: 'publish',
    billingEnabled: false,
    facts: {
      assistantExplained: true,
      assistantPublished: false,
      questionsTested: 1,
      simulatorTested: false,
      subscriptionActive: false,
      subscriptionAllowsAi: true,
      whatsappConnected: false,
      aiEnabled: false,
      firstConversation: false,
      ...next,
    },
  };
}

function installWindow(hash: string) {
  const assign = vi.fn();
  vi.stubGlobal('window', {
    location: { hash, pathname: '/', assign },
    sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
    dispatchEvent: vi.fn(),
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  return assign;
}

function jsonResponse(body: Progress) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

async function freshModule() {
  vi.resetModules();
  return import('../src/first-steps');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('publicar antes de testar sob o poll do tutorial', () => {
  it('abre a Etapa 2 mesmo quando o poll já viu published=true', async () => {
    installWindow('#assistente/publicar');
    const unpublished = progress({});
    const published = progress({ assistantPublished: true });
    const queue = [unpublished, published, published];
    const fetchMock = vi.fn(async () => jsonResponse(queue.shift() ?? published));
    vi.stubGlobal('fetch', fetchMock);

    const { assistantStepAfterPublish, loadProgress, nextStepAfterPublish, refreshFirstSteps } =
      await freshModule();

    // Sonda inicial do tutorial e a sonda que dispara logo após o POST de
    // publicar, antes da leitura do Meu Assistente: ela já consome a
    // transição não-publicado -> publicado como baseline.
    await refreshFirstSteps();
    await refreshFirstSteps();
    expect(nextStepAfterPublish(published, published)).toBeNull();

    // Caminho de produção em assistant.tsx depois de confirmPublication.
    const current = await loadProgress();
    expect(current.facts.assistantPublished).toBe(true);
    expect(assistantStepAfterPublish(current)).toBe('testar');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('pedido durante uma leitura em andamento agenda outra leitura com o fato novo', async () => {
    const assign = installWindow('#assistente/publicar');
    const unpublished = progress({ questionsTested: 3, simulatorTested: true });
    const published = progress({
      questionsTested: 3,
      simulatorTested: true,
      assistantPublished: true,
    });
    let releaseFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((done) => {
      releaseFirst = done;
    });
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) return firstResponse;
      return jsonResponse(published);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { refreshFirstSteps } = await freshModule();

    const first = refreshFirstSteps();
    // Segundo pedido com a primeira leitura ainda em andamento: sem fila de
    // resultado, agenda a nova leitura que roda quando a primeira termina.
    await refreshFirstSteps();
    releaseFirst(jsonResponse(unpublished));
    await first;

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/#perfil/whatsapp'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
