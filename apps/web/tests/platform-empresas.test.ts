import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMPRESAS_PAGE_META,
  EmpresaRowMenu,
  EmpresasContent,
  EmpresasPage,
  billingExemptionView,
  buildRadarItems,
  copyTenantIdToClipboard,
  copyTextToClipboard,
  fetchPlatformTenants,
  resendPlatformInvitation,
  revokePlatformInvitation,
  rowMenuItems,
  setPlatformTenantBillingExemption,
  sidebarAttentionCount,
  suspendPlatformTenant,
  tenantFilterCounts,
  tenantMatchesSearch,
  tenantProblems,
  visibleTenants,
  whatsappStateView,
  type EmpresasContentProps,
} from '../src/platform-empresas';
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

const blessingActive = makeTenant({
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'blessing-consultoria',
  name: 'Blessing Consultoria',
  billingExempt: true,
  billingExemptChangedAt: '2026-12-01T12:00:00.000Z',
  billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
  whatsappConnected: true,
  whatsappState: 'attention',
  owner: { email: 'blessing@empresa.com.br', displayName: 'Blessing Consultoria' },
  activePlaybookVersion: null,
});
const blessingSuspended = makeTenant({
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'blessing-consultoria-2',
  name: 'Blessing Consultoria',
  operationalStatus: 'SUSPENDED',
  whatsappState: 'never',
  owner: null,
  pendingOwnerInvite: {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'convite@empresa.com.br',
    expiresAt: '2026-12-20T12:00:00.000Z',
    deliveryStatus: 'SENT',
  },
  activePlaybookVersion: null,
});
const homolog = makeTenant({
  id: '44444444-4444-4444-8444-444444444444',
  slug: 'pulso-homolog',
  name: 'Pulso - Homolog',
  whatsappConnected: true,
  whatsappState: 'disconnected',
  owner: { email: 'admin@pulso.com.br', displayName: 'Administrador Pulso' },
  activePlaybookVersion: 'homolog-20261021',
});
const sooskca = makeTenant({
  id: '55555555-5555-4555-8555-555555555555',
  slug: 'sooskca',
  name: 'sooskca',
  owner: { email: 'jose@empresa.com.br', displayName: 'José Araújo' },
  activePlaybookVersion: null,
});
const tenants = [blessingActive, blessingSuspended, homolog, sooskca];

describe('EMPRESAS_PAGE_META', () => {
  it('traz o título e o subtítulo do desenho para o cabeçalho do shell', () => {
    expect(EMPRESAS_PAGE_META).toEqual({
      title: 'Empresas',
      subtitle: 'Contas de clientes, proprietários e acesso de suporte.',
    });
  });
});

describe('billingExemptionView (ação de isentar/remover; rótulo vem do estado)', () => {
  it('empresa sem isenção: cobrança normal e ação de isentar', () => {
    expect(billingExemptionView(false)).toEqual({
      state: 'Cobrança normal',
      action: 'Isentar de cobrança',
      nextExempt: true,
    });
  });

  it('empresa isenta: isenta de cobrança e ação de remover', () => {
    expect(billingExemptionView(true)).toEqual({
      state: 'Isenta de cobrança',
      action: 'Remover isenção',
      nextExempt: false,
    });
  });
});

describe('whatsappStateView (D9)', () => {
  it('connected vira Conectado', () => {
    expect(whatsappStateView('connected')).toEqual({ label: 'Conectado', marker: 'ok' });
  });

  it('attention e disconnected viram Verificar conexão', () => {
    expect(whatsappStateView('attention')).toEqual({
      label: 'Verificar conexão',
      marker: 'verificar',
    });
    expect(whatsappStateView('disconnected')).toEqual({
      label: 'Verificar conexão',
      marker: 'verificar',
    });
  });

  it('never vira Não configurado', () => {
    expect(whatsappStateView('never')).toEqual({ label: 'Não configurado', marker: 'nenhum' });
  });
});

describe('problemas, filtros e contagens', () => {
  it('lista os problemas do mais grave ao mais leve', () => {
    expect(tenantProblems(blessingSuspended, tenants).map((problem) => problem.label)).toEqual([
      'Empresa suspensa',
      'Sem proprietário ativo',
      'WhatsApp não configurado',
      'Informações não publicadas',
      'Nome repetido em outra empresa',
    ]);
    expect(tenantProblems(blessingActive, tenants).map((problem) => problem.label)).toEqual([
      'WhatsApp a verificar',
      'Informações não publicadas',
      'Nome repetido em outra empresa',
    ]);
  });

  it('conta cada filtro a partir dos dados reais', () => {
    expect(tenantFilterCounts(tenants)).toEqual({
      todas: 4,
      ativa: 3,
      suspensa: 1,
      isenta: 1,
      atencao: 4,
    });
  });

  it('o filtro "Precisam de atenção" ignora problema só de informação', () => {
    const clean = makeTenant({
      id: '66666666-6666-4666-8666-666666666666',
      whatsappState: 'connected',
      whatsappConnected: true,
    });
    const duplicateOnly = makeTenant({
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Empresa Exemplo',
      whatsappState: 'connected',
      whatsappConnected: true,
    });
    expect(tenantFilterCounts([clean, duplicateOnly]).atencao).toBe(0);
    expect(visibleTenants([clean, duplicateOnly], 'atencao', '', 'atencao')).toEqual([]);
  });

  it('o filtro "Precisam de atenção" inclui pagamento pendente e IA pausada por atraso', () => {
    const cleanBase = {
      whatsappState: 'connected' as const,
      whatsappConnected: true,
    };
    const pending = makeTenant({
      ...cleanBase,
      id: '66666666-6666-4666-8666-666666666666',
      billing: { state: 'pending', daysLeft: 2, graceEndsAt: '2026-12-20T00:00:00.000Z' },
    });
    const paused = makeTenant({
      ...cleanBase,
      id: '77777777-7777-4777-8777-777777777777',
      billing: { state: 'paused', daysLeft: null, graceEndsAt: null },
    });
    const clean = makeTenant({ ...cleanBase, id: '88888888-8888-4888-8888-888888888888' });
    expect(tenantProblems(pending, [pending]).map((problem) => problem.label)).toEqual([
      'Pagamento pendente',
    ]);
    expect(tenantProblems(paused, [paused]).map((problem) => problem.label)).toEqual([
      'IA pausada por atraso',
    ]);
    expect(tenantFilterCounts([clean, pending, paused]).atencao).toBe(2);
    expect(
      visibleTenants([clean, pending, paused], 'atencao', '', 'nome').map((tenant) => tenant.id),
    ).toEqual(expect.arrayContaining([pending.id, paused.id]));
    expect(sidebarAttentionCount([clean, pending, paused])).toBe(2);
  });

  it('o filtro "Precisam de atenção" inclui empresa em 80% do teto de IA e no teto', () => {
    const cleanBase = {
      whatsappState: 'connected' as const,
      whatsappConnected: true,
    };
    const at80 = makeTenant({
      ...cleanBase,
      id: '66666666-6666-4666-8666-666666666666',
      ai: { spentMicroUsd: 8_000_000, capMicroUsd: 10_000_000, capRevision: 1 },
    });
    const atCap = makeTenant({
      ...cleanBase,
      id: '77777777-7777-4777-8777-777777777777',
      ai: { spentMicroUsd: 12_000_000, capMicroUsd: 10_000_000, capRevision: 1 },
    });
    const below = makeTenant({
      ...cleanBase,
      id: '88888888-8888-4888-8888-888888888888',
      ai: { spentMicroUsd: 7_900_000, capMicroUsd: 10_000_000, capRevision: 1 },
    });
    const noCap = makeTenant({
      ...cleanBase,
      id: '99999999-9999-4999-8999-999999999999',
      ai: { spentMicroUsd: 99_000_000, capMicroUsd: null, capRevision: 1 },
    });
    expect(tenantProblems(at80, [at80])).toEqual([
      { tone: 'warning', key: 'ia-teto', label: 'IA em 80% do teto' },
    ]);
    expect(tenantProblems(atCap, [atCap])).toEqual([
      { tone: 'danger', key: 'ia-teto', label: 'IA no teto' },
    ]);
    expect(tenantFilterCounts([below, noCap, at80, atCap]).atencao).toBe(2);
    expect(
      visibleTenants([below, noCap, at80, atCap], 'atencao', '', 'nome')
        .map((tenant) => tenant.id)
        .sort(),
    ).toEqual([at80.id, atCap.id].sort());
    expect(sidebarAttentionCount([below, noCap, at80, atCap])).toBe(2);
  });
});

describe('busca e ordenação', () => {
  it('casa nome, proprietário, slug e ID sem diferenciar maiúsculas', () => {
    expect(tenantMatchesSearch(blessingActive, 'blessing')).toBe(true);
    expect(tenantMatchesSearch(homolog, 'administrador')).toBe(true);
    expect(tenantMatchesSearch(sooskca, 'jose@empresa')).toBe(true);
    expect(tenantMatchesSearch(homolog, 'pulso-homolog')).toBe(true);
    expect(tenantMatchesSearch(sooskca, '55555555')).toBe(true);
    expect(tenantMatchesSearch(sooskca, 'inexistente')).toBe(false);
    expect(tenantMatchesSearch(sooskca, '  ')).toBe(true);
  });

  it('filtra e ordena por urgência, nome e mais recentes', () => {
    expect(visibleTenants(tenants, 'todas', '', 'atencao').map((tenant) => tenant.id)).toEqual([
      blessingSuspended.id,
      blessingActive.id,
      sooskca.id,
      homolog.id,
    ]);
    expect(visibleTenants(tenants, 'todas', '', 'nome').map((tenant) => tenant.name)).toEqual([
      'Blessing Consultoria',
      'Blessing Consultoria',
      'Pulso - Homolog',
      'sooskca',
    ]);
    expect(visibleTenants(tenants, 'todas', '', 'recentes').map((tenant) => tenant.id)).toEqual([
      sooskca.id,
      homolog.id,
      blessingSuspended.id,
      blessingActive.id,
    ]);
    expect(visibleTenants(tenants, 'suspensa', '', 'nome')).toEqual([blessingSuspended]);
    expect(visibleTenants(tenants, 'todas', 'homolog', 'nome')).toEqual([homolog]);
  });
});

describe('selo da barra lateral', () => {
  it('conta o mesmo total do cartão "Precisam de atenção"', () => {
    expect(sidebarAttentionCount(tenants)).toBe(4);
    expect(sidebarAttentionCount([sooskca])).toBe(1);
    expect(sidebarAttentionCount([])).toBe(0);
  });
});

describe('radar "Precisa de você"', () => {
  it('deriva avisos com título, ação e empresas alvo', () => {
    const items = buildRadarItems(tenants);
    expect(items.map((item) => [item.title, item.actionLabel, item.action])).toEqual([
      ['2 empresas com o nome Blessing Consultoria', 'Comparar', 'compare'],
      ['2 números de WhatsApp a verificar', 'Verificar agora', 'verify'],
      ['1 empresa sem proprietário ativo', 'Ver', 'details'],
      ['2 empresas ativas sem informações publicadas', 'Filtrar', 'filter'],
    ]);
    expect(items[0].tenants).toEqual([blessingActive, blessingSuspended]);
    expect(items[0].subtitle).toContain('suspensa e sem proprietário');
    expect(items[1].tenants).toEqual([blessingActive, homolog]);
    expect(items[2].tenants).toEqual([blessingSuspended]);
  });

  it('reserva Kapso vazia ou com uma conta entra no topo; com duas, some', () => {
    expect(buildRadarItems(tenants, [], 0)[0]).toEqual(
      expect.objectContaining({
        key: 'reserva',
        tone: 'danger',
        title: 'Reserva Kapso vazia',
        actionLabel: 'Adicionar conta',
        action: 'kapso',
        tenants: [],
      }),
    );
    expect(buildRadarItems(tenants, [], 1)[0]).toEqual(
      expect.objectContaining({
        key: 'reserva',
        tone: 'warning',
        title: 'Reserva Kapso com 1 conta',
        action: 'kapso',
      }),
    );
    expect(buildRadarItems(tenants, [], 2).map((item) => item.key)).not.toContain('reserva');
    expect(buildRadarItems(tenants, [], null).map((item) => item.key)).not.toContain('reserva');
    expect(buildRadarItems(tenants, []).map((item) => item.key)).not.toContain('reserva');
    expect(buildRadarItems(tenants, ['reserva'], 0).map((item) => item.key)).not.toContain(
      'reserva',
    );
  });

  it('reúne pagamento pendente e IA pausada do radar', () => {
    const pending = makeTenant({
      id: '66666666-6666-4666-8666-666666666666',
      billing: { state: 'pending', daysLeft: 2, graceEndsAt: '2026-12-20T00:00:00.000Z' },
    });
    const paused = makeTenant({
      id: '77777777-7777-4777-8777-777777777777',
      billing: { state: 'paused', daysLeft: null, graceEndsAt: null },
    });
    const billingItems = buildRadarItems([pending, paused]).filter(
      (item) => item.key === 'cobranca',
    );
    expect(billingItems).toHaveLength(1);
    expect(billingItems[0]).toEqual(
      expect.objectContaining({
        tone: 'danger',
        title: '2 empresas com pagamento em atraso',
        action: 'filter',
        tenants: [pending, paused],
      }),
    );
    expect(billingItems[0]?.subtitle).toContain('Pagamento pendente');
    expect(billingItems[0]?.subtitle).toContain('IA pausada por atraso');
  });

  it('respeita os avisos dispensados na sessão', () => {
    expect(buildRadarItems(tenants, ['wa', 'dono']).map((item) => item.key)).toEqual([
      'dup:Blessing Consultoria',
      'info',
    ]);
    expect(buildRadarItems([sooskca]).map((item) => item.key)).toEqual(['info']);
  });
});

describe('menu da linha (modelo)', () => {
  it('empresa ativa sem convite: detalhes, isenção, copiar ID e suspender', () => {
    expect(rowMenuItems(sooskca).map((item) => [item.key, item.label])).toEqual([
      ['details', 'Ver detalhes'],
      ['exemption', 'Isentar de cobrança'],
      ['copy-id', 'Copiar ID'],
      ['status', 'Suspender empresa'],
    ]);
    expect(rowMenuItems(sooskca).find((item) => item.key === 'status')?.tone).toBe('danger');
  });

  it('empresa suspensa e isenta inverte os rótulos de status e isenção', () => {
    const suspendedExempt = makeTenant({
      operationalStatus: 'SUSPENDED',
      billingExempt: true,
      billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
    });
    expect(rowMenuItems(suspendedExempt).map((item) => item.label)).toEqual([
      'Ver detalhes',
      'Remover isenção',
      'Copiar ID',
      'Reativar empresa',
    ]);
  });

  it('convite pendente ganha renovar e revogar, sem perder os demais itens', () => {
    expect(rowMenuItems(blessingSuspended).map((item) => [item.key, item.label])).toEqual([
      ['details', 'Ver detalhes'],
      ['exemption', 'Isentar de cobrança'],
      ['copy-id', 'Copiar ID'],
      ['resend-invite', 'Renovar convite'],
      ['revoke-invite', 'Revogar convite'],
      ['status', 'Reativar empresa'],
    ]);
  });
});

describe('copiar ID da empresa', () => {
  it('só mostra "copiado" depois que a escrita resolve', async () => {
    const showToast = vi.fn();
    let resolveWrite: () => void = () => undefined;
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        }),
    );

    const pending = copyTenantIdToClipboard(
      'tenant-1',
      showToast as (message: string, tone?: 'success' | 'danger' | 'info') => void,
      writeText,
    );
    expect(showToast).not.toHaveBeenCalled();

    resolveWrite();
    await expect(pending).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('tenant-1');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toBe('ID tenant-1 copiado.');
  });

  it('quando a escrita falha, mostra erro com o ID para copiar à mão, nunca sucesso', async () => {
    const showToast = vi.fn();
    const writeText = vi.fn(async () => {
      throw new Error('sem permissão');
    });

    await expect(
      copyTenantIdToClipboard(
        'tenant-1',
        showToast as (message: string, tone?: 'success' | 'danger' | 'info') => void,
        writeText,
      ),
    ).resolves.toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      'Não deu para copiar o ID. Copie à mão: tenant-1',
      'danger',
    );
    expect(showToast.mock.calls.map((call) => call[0]).join(' ')).not.toContain('copiado.');
  });

  it('copyTextToClipboard devolve false quando o navegador não deixa escrever', async () => {
    await expect(
      copyTextToClipboard('abc', async () => {
        throw new Error('bloqueado');
      }),
    ).resolves.toBe(false);
    await expect(copyTextToClipboard('abc', async () => undefined)).resolves.toBe(true);
  });
});

describe('chamadas reais da administração', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubFetch(response: { ok: boolean; json?: () => Promise<unknown> }) {
    const fetchMock = vi.fn(async () => ({
      ok: response.ok,
      json: response.json ?? (async () => ({})),
    }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      dispatchEvent: vi.fn(() => true),
    });
    return fetchMock;
  }

  it('suspender e isentar usam os caminhos e o corpo do legado', async () => {
    const fetchMock = stubFetch({ ok: true });
    await suspendPlatformTenant('tenant-1');
    await setPlatformTenantBillingExemption('tenant-1', true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/platform/tenants/tenant-1/suspend',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/platform/tenants/tenant-1/billing-exemption',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ exempt: true }) }),
    );
  });

  it('renovar devolve a entrega manual e revogar apaga o convite', async () => {
    const fetchMock = stubFetch({
      ok: true,
      json: async () => ({ delivery: { mode: 'manual', url: 'https://pulso.example/convite/x' } }),
    });
    await expect(resendPlatformInvitation('convite-1')).resolves.toEqual({
      mode: 'manual',
      url: 'https://pulso.example/convite/x',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/platform/invitations/convite-1/resend',
      expect.objectContaining({ method: 'POST' }),
    );

    const secondFetch = stubFetch({ ok: true });
    await revokePlatformInvitation('convite-1');
    expect(secondFetch).toHaveBeenCalledWith(
      '/api/platform/invitations/convite-1',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('resposta de erro vira a mensagem em português do legado', async () => {
    stubFetch({ ok: false });
    await expect(suspendPlatformTenant('tenant-1')).rejects.toThrow(
      'Não foi possível suspender a empresa.',
    );
    await expect(fetchPlatformTenants()).rejects.toThrow('Não foi possível carregar as empresas.');
  });
});

/* ---------- renderização e cliques ---------- */

function contentProps(overrides: Partial<EmpresasContentProps> = {}): EmpresasContentProps {
  return {
    tenants,
    status: 'ready',
    filter: 'todas',
    query: '',
    sort: 'atencao',
    onQueryChange: vi.fn(),
    onFilterChange: vi.fn(),
    onSortChange: vi.fn(),
    onClearFilters: vi.fn(),
    onCreate: vi.fn(),
    onRetry: vi.fn(),
    onOpenDetails: vi.fn(),
    onEnterSupport: vi.fn(),
    onToggleMenu: vi.fn(),
    onMenuSelect: vi.fn(),
    onDismissRadar: vi.fn(),
    onRadarAction: vi.fn(),
    onCopyInviteLink: vi.fn(),
    ...overrides,
  };
}

function contentTree(overrides: Partial<EmpresasContentProps> = {}) {
  const props = contentProps(overrides);
  return { props, tree: EmpresasContent(props) };
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((child) => textOf(child)).join('');
  if (!isValidElement(node)) return '';
  const children = (node.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  return list.map((child) => textOf(child)).join('');
}

type Clickable = { text: string; onClick: (event: unknown) => void };

function collectByType(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child) => collectByType(child, type));
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  const children = (element.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  const own = element.type === type ? [element] : [];
  return [...own, ...list.flatMap((child) => collectByType(child, type))];
}

function collectButtons(node: ReactNode): Clickable[] {
  return collectByType(node, 'button').map((element) => ({
    text: textOf(element),
    onClick: element.props.onClick as (event: unknown) => void,
  }));
}

function fakeClickEvent(rect = { top: 10, bottom: 46, left: 300, right: 336 }) {
  return {
    stopPropagation: vi.fn(),
    preventDefault: vi.fn(),
    target: { closest: () => null },
    currentTarget: { getBoundingClientRect: () => rect },
  };
}

function findButton(buttons: Clickable[], label: string): Clickable {
  const found = buttons.find((button) => button.text.includes(label));
  if (!found) throw new Error(`botão não encontrado: ${label}`);
  return found;
}

describe('EmpresasContent (carregado)', () => {
  it('mostra cabeça com busca, saúde, radar, chips, ordenação e tabela do desenho', () => {
    const { tree } = contentTree();
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Buscar empresa');
    expect(markup).toContain('placeholder="Empresa, proprietário ou ID"');
    expect(markup).toContain('Criar empresa');
    expect(markup).not.toContain('Orçamento de IA não configurado');
    for (const label of [
      'Empresas',
      'Ativas',
      'Suspensas',
      'Isentas',
      'Precisam de atenção',
      'no total',
      'usando a Pulso',
      'sem acesso',
      'sem cobrança',
      'algo a resolver',
    ]) {
      expect(markup, label).toContain(label);
    }
    expect(markup).toContain('Precisa de você');
    expect(markup).toContain('Encontrado olhando as 4 empresas');
    expect(markup).toContain('2 empresas com o nome Blessing Consultoria');
    expect(markup).toContain('Comparar');
    expect(markup).toContain('Verificar agora');
    for (const label of ['Todas', 'Ativas', 'Suspensas', 'Isentas', 'Precisam de atenção']) {
      expect(markup, label).toContain(label);
    }
    expect(markup).toContain('Mais urgentes primeiro');
    expect(markup).toContain('Nome (A a Z)');
    expect(markup).toContain('Mais recentes');
    expect(markup).toContain('Ordenar');
    for (const column of ['Empresa', 'Proprietário', 'WhatsApp', 'Informações', 'Cobrança']) {
      expect(markup, column).toContain(`>${column}</span>`);
    }
  });

  it('mostra slug sob o nome, selos, WhatsApp em 3 estados, informações e cobrança', () => {
    const { tree } = contentTree();
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('pa-co-id');
    expect(markup).toContain('blessing-consultoria');
    expect(markup).toContain('>Ativa</span>');
    expect(markup).toContain('>Suspensa</span>');
    expect(markup).toContain('>Isenta</span>');
    expect(markup).toContain('Nome repetido');
    expect(markup).toContain('Verificar conexão');
    expect(markup).toContain('Número cadastrado');
    expect(markup).toContain('Não configurado');
    expect(markup).toContain('Publicado');
    expect(markup).toContain('homolog-20261021');
    expect(markup).toContain('Não publicado');
    expect(markup).toContain('Isenta de cobrança');
    expect(markup).not.toContain('Teste grátis sem prazo');
    expect(markup).toContain('Cobrança normal');
    expect(markup).toContain('data-tone="brand"');
    expect(markup).toContain('Sem proprietário ativo');
    expect(markup).toContain('Convite pendente · convite@empresa.com.br');
    expect(markup).toContain('pa-meta-m');
    expect(markup).toContain('pa-acc');
    expect(markup).toContain('aria-label="Mais ações para Blessing Consultoria"');
    expect(markup).toContain('data-status="suspensa"');
  });

  it('conectado aparece como Conectado com a bolinha ok', () => {
    const connected = makeTenant({ whatsappState: 'connected', whatsappConnected: true });
    const { tree } = contentTree({ tenants: [connected] });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Conectado');
    expect(markup).toContain('data-s="ok"');
  });

  it('cada controle visível chama a ação correspondente', () => {
    const props = contentProps();
    const tree = EmpresasContent(props);
    const buttons = collectButtons(tree);
    const click = fakeClickEvent();

    findButton(buttons, 'Criar empresa').onClick(click);
    expect(props.onCreate).toHaveBeenCalledTimes(1);

    buttons.find((button) => button.text.includes('Suspensas'))?.onClick(click);
    expect(props.onFilterChange).toHaveBeenCalledWith('suspensa');
    buttons.find((button) => button.text.includes('Precisam de atenção'))?.onClick(click);
    expect(props.onFilterChange).toHaveBeenCalledWith('atencao');

    findButton(buttons, 'Comparar').onClick(click);
    expect(props.onRadarAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'compare', actionLabel: 'Comparar' }),
    );
    findButton(buttons, 'Filtrar').onClick(click);
    expect(props.onRadarAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'filter', actionLabel: 'Filtrar' }),
    );
    findButton(buttons, 'Verificar agora').onClick(click);
    expect(props.onRadarAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'verify', actionLabel: 'Verificar agora' }),
    );

    findButton(buttons, 'Acessar painel').onClick(click);
    expect(props.onEnterSupport).toHaveBeenCalledWith(blessingSuspended);

    const search = collectByType(tree, 'input').find(
      (element) => element.props.placeholder === 'Empresa, proprietário ou ID',
    );
    (search?.props.onChange as (event: unknown) => void)({
      target: { value: 'homolog' },
    });
    expect(props.onQueryChange).toHaveBeenCalledWith('homolog');

    const select = collectByType(tree, 'select')[0];
    (select?.props.onChange as (event: unknown) => void)({ target: { value: 'nome' } });
    expect(props.onSortChange).toHaveBeenCalledWith('nome');
  });

  it('linha abre os detalhes, mas clique em botão não abre', () => {
    const props = contentProps();
    const tree = EmpresasContent(props);
    const row = collectByType(tree, 'div').find((element) => element.props.className === 'pa-trow');
    const rowClick = row?.props.onClick as (event: unknown) => void;
    rowClick({ target: { closest: () => null } });
    expect(props.onOpenDetails).toHaveBeenCalledWith(blessingSuspended);
    rowClick({
      target: { closest: (selector: string) => (selector.includes('button') ? {} : null) },
    });
    expect(props.onOpenDetails).toHaveBeenCalledTimes(1);

    const toggleButtons = collectByType(tree, 'button').filter(
      (element) => element.props['aria-haspopup'] === 'menu',
    );
    const toggleClick = toggleButtons[0]?.props.onClick as (event: unknown) => void;
    const click = fakeClickEvent();
    toggleClick(click);
    expect(props.onToggleMenu).toHaveBeenCalledWith(
      blessingSuspended,
      expect.objectContaining({ top: 10, bottom: 46 }),
    );
  });

  it('link manual do convite aparece com o botão de copiar ligado', () => {
    const props = contentProps({ manualInviteUrl: 'https://pulso.example/convite/manual' });
    const tree = EmpresasContent(props);
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Link do convite');
    expect(markup).toContain('https://pulso.example/convite/manual');
    findButton(collectButtons(tree), 'Copiar link').onClick(fakeClickEvent());
    expect(props.onCopyInviteLink).toHaveBeenCalledTimes(1);
  });
});

describe('EmpresaRowMenu', () => {
  it('renderiza o modelo do menu e devolve a chave clicada', () => {
    const onSelect = vi.fn();
    const tree = EmpresaRowMenu({ tenant: blessingSuspended, onSelect });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('role="menu"');
    const buttons = collectButtons(tree);
    expect(buttons.map((button) => button.text.trim())).toEqual([
      'Ver detalhes',
      'Isentar de cobrança',
      'Copiar ID',
      'Renovar convite',
      'Revogar convite',
      'Reativar empresa',
    ]);
    findButton(buttons, 'Copiar ID').onClick(fakeClickEvent());
    findButton(buttons, 'Renovar convite').onClick(fakeClickEvent());
    findButton(buttons, 'Reativar empresa').onClick(fakeClickEvent());
    expect(onSelect.mock.calls.map((call) => call[0])).toEqual([
      'copy-id',
      'resend-invite',
      'status',
    ]);
  });
});

describe('estados de loading, erro e vazio', () => {
  it('carregando mostra o chamado do legado com o spinner', () => {
    const { tree } = contentTree({ status: 'loading', tenants: [] });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('pa-spinner');
    expect(markup).toContain('Carregando empresas…');
    expect(markup).not.toContain('pa-table');
  });

  it('erro mostra a mensagem do servidor e o botão de tentar de novo', () => {
    const props = contentProps({
      status: 'error',
      tenants: [],
      errorMessage: 'Não foi possível carregar as empresas.',
    });
    const tree = EmpresasContent(props);
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('data-tone="error"');
    expect(markup).toContain('Não foi possível carregar as empresas.');
    findButton(collectButtons(tree), 'Tentar de novo').onClick(fakeClickEvent());
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('sem nenhuma empresa o vazio é o de cadastro, com criar empresa', () => {
    const { tree } = contentTree({ tenants: [] });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Nenhuma empresa cadastrada.');
    expect(markup).not.toContain('Nenhuma empresa com esse filtro');
  });

  it('busca sem resultado mostra o vazio do desenho e limpa os filtros', () => {
    const props = contentProps({ query: 'xyz' });
    const tree = EmpresasContent(props);
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Nenhuma empresa com esse filtro');
    expect(markup).toContain('Nada encontrado para “xyz”.');
    findButton(collectButtons(tree), 'Limpar filtros').onClick(fakeClickEvent());
    expect(props.onClearFilters).toHaveBeenCalledTimes(1);
  });
});

describe('EmpresasPage', () => {
  it('fora do navegador a primeira pintura é o estado de carregamento', () => {
    const markup = renderToStaticMarkup(
      createElement(EmpresasPage, { onEnterSupport: vi.fn(async () => undefined) }),
    );
    expect(markup).toContain('Carregando empresas…');
    expect(markup).toContain('placeholder="Empresa, proprietário ou ID"');
  });
});
