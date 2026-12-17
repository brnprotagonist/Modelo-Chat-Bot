import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PLATFORM_PAGE_META,
  PlatformPage,
  billingExemptionView,
  loadKapsoFreeCount,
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
    billingExempt: false,
    billingExemptChangedAt: null,
    whatsappConnected: false,
    whatsappState: 'never',
    owner: { email: 'dono@empresa.com.br', displayName: 'Dona Exemplo' },
    pendingOwnerInvite: null,
    activePlaybookVersion: 'v2',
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
  it('empresas: contagem de atenção em vermelho, zero sem selo', () => {
    expect(platformNavBadge('empresas', 3)).toEqual({
      label: '3',
      tone: 'danger',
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

  it('falhas em vermelho e orçamento com "!" em âmbar; inválida some', () => {
    expect(platformNavBadge('falhas', 2)).toEqual({ label: '2', tone: 'danger' });
    expect(platformNavBadge('falhas', 0)).toBeNull();
    expect(platformNavBadge('orcamento', 1)).toEqual({ label: '!', tone: 'warning' });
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
