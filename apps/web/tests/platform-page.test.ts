import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PLATFORM_PAGE_META,
  PlatformPage,
  billingExemptionView,
  loadFalhasBadgeCount,
  loadKapsoFreeCount,
  loadOrcamentoBadgeCount,
  platformNavBadge,
  platformPageMeta,
  platformStatusText,
} from '../src/platform';
import { EMPRESAS_PAGE_META } from '../src/platform-empresas';
import { FALHAS_PAGE_META } from '../src/platform-falhas';
import { KAPSO_PAGE_META } from '../src/platform-kapso';
import { ORCAMENTO_PAGE_META } from '../src/platform-orcamento';
import type { PlatformTenant } from '../src/platform-types';

function makeTenant(overrides: Partial<PlatformTenant> = {}): PlatformTenant {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'empresa-exemplo',
    name: 'Empresa Exemplo',
    operationalStatus: 'ACTIVE',
    segment: null,
    ownerWhatsapp: null,
    billingExempt: false,
    billingExemptChangedAt: null,
    billing: { state: 'normal', daysLeft: null, graceEndsAt: null },
    whatsappConnected: false,
    whatsappState: 'never',
    owner: { email: 'dono@empresa.com.br', displayName: 'Dona Exemplo' },
    pendingOwnerInvite: null,
    activePlaybookVersion: 'v2',
    ai: { spentMicroUsd: 0, capMicroUsd: 10_000_000, capRevision: 1 },
    ...overrides,
  };
}

describe('platformPageMeta', () => {
  it('monta título e subtítulo de cada página a partir dos *_PAGE_META', () => {
    expect(platformPageMeta('empresas')).toEqual(EMPRESAS_PAGE_META);
    expect(platformPageMeta('kapso')).toEqual(KAPSO_PAGE_META);
    expect(platformPageMeta('falhas')).toEqual(FALHAS_PAGE_META);
    expect(platformPageMeta('orcamento')).toEqual(ORCAMENTO_PAGE_META);
    expect(Object.keys(PLATFORM_PAGE_META)).toEqual(['empresas', 'kapso', 'falhas', 'orcamento']);
  });
});

describe('billingExemptionView (reexportado do legado)', () => {
  it('mantém os dois rótulos de cobrança', () => {
    expect(billingExemptionView(false).action).toBe('Isentar de cobrança');
    expect(billingExemptionView(true).action).toBe('Remover isenção');
  });
});

describe('platformNavBadge', () => {
  it('empresas: contagem de atenção em selo neutro, zero sem selo', () => {
    expect(platformNavBadge('empresas', 3)).toEqual({
      label: '3',
      title: 'Empresas que precisam de atenção',
    });
    expect(platformNavBadge('empresas', 0)).toBeNull();
  });

  it('kapso: sempre visível, vermelha vazia e âmbar com uma conta', () => {
    expect(platformNavBadge('kapso', 0)).toEqual({
      label: '0',
      tone: 'danger',
      title: 'Contas disponíveis',
    });
    expect(platformNavBadge('kapso', 1)).toEqual({
      label: '1',
      tone: 'warning',
      title: 'Contas disponíveis',
    });
    expect(platformNavBadge('kapso', 4)).toEqual({ label: '4', title: 'Contas disponíveis' });
  });

  it('falhas em vermelho e orçamento conta empresas em 80% do teto, em âmbar; inválida some', () => {
    expect(platformNavBadge('falhas', 2)).toEqual({ label: '2', tone: 'danger' });
    expect(platformNavBadge('falhas', 0)).toBeNull();
    expect(platformNavBadge('orcamento', 2)).toEqual({
      label: '2',
      tone: 'warning',
      title: 'Empresas em 80% do teto de IA',
    });
    expect(platformNavBadge('orcamento', 0)).toBeNull();
    expect(platformNavBadge('empresas', Number.NaN)).toBeNull();
    expect(platformNavBadge('falhas', -1)).toBeNull();
  });
});

describe('platformStatusText', () => {
  it('conta ativas do total; sem empresas não diz nada', () => {
    expect(platformStatusText([])).toBeUndefined();
    expect(
      platformStatusText([
        makeTenant(),
        makeTenant({ id: '22222222-2222-4222-8222-222222222222', operationalStatus: 'SUSPENDED' }),
      ]),
    ).toBe('1 de 2 empresas ativas');
  });
});

describe('loadKapsoFreeCount', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubFetch(response: { ok: boolean; json?: () => Promise<unknown> }) {
    const fetchMock = vi.fn(async () => ({
      ok: response.ok,
      json: response.json ?? (async () => []),
    }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      dispatchEvent: vi.fn(() => true),
    });
    return fetchMock;
  }

  it('conta só as contas disponíveis da reserva', async () => {
    const fetchMock = stubFetch({
      ok: true,
      json: async () => [
        { status: 'available' },
        { status: 'in_use' },
        { status: 'available' },
        { status: 'disabled' },
      ],
    });
    await expect(loadKapsoFreeCount()).resolves.toBe(2);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/platform/kapso-accounts',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('falha ou resposta estranha vira null, sem derrubar a página', async () => {
    stubFetch({ ok: false });
    await expect(loadKapsoFreeCount()).resolves.toBeNull();

    stubFetch({ ok: true, json: async () => ({}) });
    await expect(loadKapsoFreeCount()).resolves.toBeNull();
  });
});

describe('loadFalhasBadgeCount', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubRoutes(routes: Record<string, { ok: boolean; json?: () => Promise<unknown> }>) {
    const fetchMock = vi.fn(async (url: string) => {
      const route = Object.entries(routes).find(([path]) => String(url).includes(path));
      return { ok: route?.[1].ok ?? false, json: route?.[1].json ?? (async () => ({})) };
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      dispatchEvent: vi.fn(() => true),
    });
    return fetchMock;
  }

  it('soma empresas a verificar e registros de falha já na abertura', async () => {
    stubRoutes({
      '/api/platform/whatsapp-connection-failures': {
        ok: true,
        json: async () => ({ failures: [{ id: 'f1' }, { id: 'f2' }] }),
      },
      '/api/platform/tenants': {
        ok: true,
        json: async () => [
          makeTenant({ whatsappState: 'attention' }),
          makeTenant({ id: '22222222-2222-4222-8222-222222222222', whatsappState: 'disconnected' }),
          makeTenant({ id: '33333333-3333-4333-8333-333333333333', whatsappState: 'connected' }),
          makeTenant({ id: '44444444-4444-4444-8444-444444444444', whatsappState: 'never' }),
        ],
      },
    });
    await expect(loadFalhasBadgeCount()).resolves.toBe(4);
  });

  it('falha em qualquer leitura vira null, sem derrubar a página', async () => {
    stubRoutes({
      '/api/platform/whatsapp-connection-failures': { ok: false },
      '/api/platform/tenants': { ok: true, json: async () => [] },
    });
    await expect(loadFalhasBadgeCount()).resolves.toBeNull();

    stubRoutes({
      '/api/platform/whatsapp-connection-failures': {
        ok: true,
        json: async () => ({ failures: 'quebrado' }),
      },
      '/api/platform/tenants': { ok: true, json: async () => [] },
    });
    await expect(loadFalhasBadgeCount()).resolves.toBeNull();
  });
});

describe('loadOrcamentoBadgeCount', () => {
  it('conta empresas em 80% ou mais de um teto não nulo da lista lida', () => {
    const at80 = makeTenant({
      id: '22222222-2222-4222-8222-222222222222',
      ai: { spentMicroUsd: 8_000_000, capMicroUsd: 10_000_000, capRevision: 1 },
    });
    const below = makeTenant({
      id: '33333333-3333-4333-8333-333333333333',
      ai: { spentMicroUsd: 7_900_000, capMicroUsd: 10_000_000, capRevision: 1 },
    });
    const noCap = makeTenant({
      id: '44444444-4444-4444-8444-444444444444',
      ai: { spentMicroUsd: 99_000_000, capMicroUsd: null, capRevision: 1 },
    });
    const atCap = makeTenant({
      id: '55555555-5555-4555-8555-555555555555',
      ai: { spentMicroUsd: 10_000_000, capMicroUsd: 10_000_000, capRevision: 1 },
    });
    expect(loadOrcamentoBadgeCount([at80, below, noCap, atCap])).toBe(2);
    expect(loadOrcamentoBadgeCount([])).toBe(0);
  });
});

describe('PlatformPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renderiza o esqueleto novo com Empresas aberta por padrão (busca stubada)', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] })),
    );
    vi.stubGlobal('window', {
      sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      dispatchEvent: vi.fn(() => true),
      location: { pathname: '/', assign: vi.fn() },
    });

    const markup = renderToStaticMarkup(
      createElement(PlatformPage, {
        user: { name: 'Ana Paula', email: 'ana@pulso.com.br' },
        onEnterSupport: vi.fn(async () => undefined),
        onSignOut: vi.fn(async () => undefined),
      }),
    );

    expect(markup).toContain('platform-admin pa-shell');
    expect(markup).toContain('>Empresas</h1>');
    expect(markup).toContain('Contas de clientes, proprietários e acesso de suporte.');
    expect(markup).toContain('placeholder="Empresa, proprietário ou ID"');
    expect(markup).toContain('Carregando empresas…');
    for (const label of ['Empresas', 'Contas Kapso', 'Conexões com falha', 'Orçamento de IA']) {
      expect(markup, label).toContain(`>${label}</span>`);
    }
    expect(markup).toContain('Ana Paula');
    expect(markup).not.toContain('platform-tabs');
    expect(markup).not.toContain('platform-tenant-card');
  });
});
