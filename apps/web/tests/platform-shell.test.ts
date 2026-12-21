import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  PLATFORM_SIDEBAR_STORAGE_KEY,
  PlatformProfilePopover,
  PlatformShell,
  platformDisplayName,
  platformInitials,
  platformNavItems,
  readPlatformSidebarState,
  savePlatformSidebarState,
} from '../src/platform-shell';
import type {
  PlatformAiBudgets,
  PlatformAlert,
  PlatformConnectionFailure,
  PlatformKapsoAccount,
  PlatformTenant,
} from '../src/platform-types';

/** Armazenamento falso com o formato de `localStorage`, para ler e gravar a preferência. */
function fakeStorage(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe('platformNavItems', () => {
  it('lista as quatro páginas na ordem do desenho, com o rótulo curto do celular', () => {
    expect(platformNavItems.map((item) => item.key)).toEqual([
      'empresas',
      'kapso',
      'falhas',
      'orcamento',
    ]);
    expect(platformNavItems.map((item) => item.label)).toEqual([
      'Empresas',
      'Contas Kapso',
      'Conexões com falha',
      'Orçamento de IA',
    ]);
    expect(platformNavItems.map((item) => item.shortLabel)).toEqual([
      'Empresas',
      'Contas',
      'Conexões',
      'Orçamento',
    ]);
  });
});

describe('preferência do menu recolhido', () => {
  it('sem valor salvo, o menu abre expandido', () => {
    expect(readPlatformSidebarState(fakeStorage())).toBe('expanded');
    expect(readPlatformSidebarState(null)).toBe('expanded');
  });

  it('valor salvo "collapsed" recolhe; qualquer outro valor expande', () => {
    expect(
      readPlatformSidebarState(fakeStorage({ [PLATFORM_SIDEBAR_STORAGE_KEY]: 'collapsed' })),
    ).toBe('collapsed');
    expect(
      readPlatformSidebarState(fakeStorage({ [PLATFORM_SIDEBAR_STORAGE_KEY]: 'outra-coisa' })),
    ).toBe('expanded');
  });

  it('grava na chave pulso.platform.sidebar', () => {
    const storage = fakeStorage();
    savePlatformSidebarState('collapsed', storage);
    expect(storage.data[PLATFORM_SIDEBAR_STORAGE_KEY]).toBe('collapsed');
    savePlatformSidebarState('expanded', storage);
    expect(storage.data[PLATFORM_SIDEBAR_STORAGE_KEY]).toBe('expanded');
  });

  it('armazenamento que lança não derruba a leitura nem a escrita', () => {
    const broken = {
      getItem: () => {
        throw new Error('bloqueado');
      },
      setItem: () => {
        throw new Error('bloqueado');
      },
    };
    expect(readPlatformSidebarState(broken)).toBe('expanded');
    expect(() => savePlatformSidebarState('collapsed', broken)).not.toThrow();
  });
});

describe('iniciais e nome de exibição', () => {
  it('iniciais vêm do primeiro e do último nome', () => {
    expect(platformInitials('Ana Paula Souza')).toBe('AS');
    expect(platformInitials('Ana Paula')).toBe('AP');
    expect(platformInitials('Ana')).toBe('AN');
    expect(platformInitials('  ')).toBe('?');
  });

  it('mostra o nome da conta ou, sem ele, o e-mail', () => {
    expect(platformDisplayName({ name: 'Ana Paula', email: 'ana@pulso.com.br' })).toBe('Ana Paula');
    expect(platformDisplayName({ name: null, email: 'ana@pulso.com.br' })).toBe('ana@pulso.com.br');
    expect(platformDisplayName({ name: '  ', email: 'ana@pulso.com.br' })).toBe('ana@pulso.com.br');
  });
});

function baseShellProps() {
  return {
    page: 'empresas' as const,
    onNavigate: vi.fn(),
    badges: {
      empresas: { label: '4' },
      kapso: { label: '0', tone: 'danger' as const, title: 'Contas disponíveis' },
      falhas: { label: '2', tone: 'danger' as const },
      orcamento: { label: '!' },
    },
    user: { name: 'Ana Paula', email: 'ana@pulso.com.br' },
    onOpenMyAccount: vi.fn(),
    onSignOut: vi.fn(),
    title: 'Empresas',
    subtitle: 'Contas de clientes, proprietários e acesso de suporte.',
    statusText: '3 de 4 empresas ativas',
    children: createElement('p', null, 'conteúdo da página'),
  };
}

function shellMarkup(overrides: Partial<ReturnType<typeof baseShellProps>> = {}) {
  return renderToStaticMarkup(createElement(PlatformShell, { ...baseShellProps(), ...overrides }));
}

describe('PlatformShell', () => {
  it('renderiza o esqueleto com os rótulos do desenho e o estado ativo', () => {
    const markup = shellMarkup();
    expect(markup).toContain('class="platform-admin pa-shell"');
    expect(markup).toContain('data-menu="expanded"');
    expect(markup).toContain('>Pular para o conteúdo</a>');
    expect(markup).toContain('href="#pa-main"');
    expect(markup).toContain('aria-label="Menu principal"');
    expect(markup).toContain('aria-label="Páginas"');
    expect(markup).toContain('>Administração</strong>');
    expect(markup).toContain('>Equipe Pulso</span>');
    expect(markup).toContain('>Plataforma no ar</strong>');
    expect(markup).toContain('3 de 4 empresas ativas');
    for (const label of ['Empresas', 'Contas Kapso', 'Conexões com falha', 'Orçamento de IA']) {
      expect(markup, label).toContain(`>${label}</span>`);
    }
    // Um aria-current na barra lateral e outro na barra do celular.
    expect(markup.match(/aria-current="page"/g)).toHaveLength(2);
    expect(markup).toContain('href="#empresas"');
  });

  it('mostra os selos de contagem e, no celular, atenção/falhas/orçamento', () => {
    const markup = shellMarkup();
    expect(markup.match(/pa-nav-count/g)).toHaveLength(4);
    expect(markup).toContain('title="Contas disponíveis"');
    expect(markup).toContain('>!</span>');
    // Barra lateral: kapso vazia e falhas em danger; no celular os mesmos
    // tons aparecem em falhas (danger) — kapso fica de fora no celular.
    expect(markup.match(/data-tone="danger"/g)).toHaveLength(3);
    expect(markup.match(/pa-mobile-nav-badge/g)).toHaveLength(3);
    expect(markup).toContain('aria-label="Navegação"');
    expect(markup).toContain('>Contas</span>');
    expect(markup).toContain('>Conexões</span>');
    expect(markup).toContain('>Orçamento</span>');
  });

  it('sem selos, a navegação continua com os itens', () => {
    const markup = shellMarkup({ badges: undefined });
    expect(markup).not.toContain('pa-nav-count');
    expect(markup).not.toContain('pa-mobile-nav-badge');
    expect(markup).toContain('>Empresas</span>');
  });

  it('título, subtítulo, ações e conteúdo da página aparecem no miolo', () => {
    const markup = shellMarkup({
      title: 'Contas Kapso',
      subtitle: 'Reserva de contas usadas para conectar o WhatsApp das empresas.',
      actions: createElement('button', { type: 'button' }, 'Adicionar conta'),
    });
    expect(markup).toContain('>Contas Kapso</h1>');
    expect(markup).toContain('Reserva de contas usadas para conectar o WhatsApp das empresas.');
    expect(markup).toContain('>Adicionar conta</button>');
    expect(markup).toContain('conteúdo da página');
  });

  it('cabeçalho mostra a pessoa logada e o menu começa fechado', () => {
    const markup = shellMarkup();
    expect(markup).toContain('aria-label="Menu do perfil"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('>Ana Paula</strong>');
    expect(markup).toContain('>AP</span>');
    expect(markup).not.toContain('role="menu"');
    expect(markup).not.toContain('>Minha conta</button>');
    expect(markup).not.toContain('>Sair da conta</button>');
  });

  it('botão de recolher anuncia o estado e recolhe com a preferência salva', () => {
    const markup = shellMarkup();
    expect(markup).toContain('aria-label="Recolher o menu"');
    expect(markup).toContain('aria-expanded="true"');

    vi.stubGlobal('window', {
      localStorage: fakeStorage({ [PLATFORM_SIDEBAR_STORAGE_KEY]: 'collapsed' }),
    });
    try {
      const collapsed = shellMarkup();
      expect(collapsed).toContain('data-menu="collapsed"');
      expect(collapsed).toContain('aria-label="Abrir o menu"');
      expect(collapsed).toContain('aria-expanded="false"');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** Botões da árvore já renderizada, com o texto visível e o clique. */
function collectButtons(node: ReactNode): { text: string; onClick: () => void }[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  const children = (element.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  const own =
    element.type === 'button' && typeof element.props.onClick === 'function'
      ? [
          {
            text: list.filter((child) => typeof child === 'string').join(''),
            onClick: element.props.onClick as () => void,
          },
        ]
      : [];
  return [...own, ...list.flatMap((child) => collectButtons(child))];
}

describe('PlatformProfilePopover', () => {
  it('tem exatamente Minha conta e Sair da conta, ligados às props', () => {
    const onOpenMyAccount = vi.fn();
    const onSignOut = vi.fn();
    const user = { name: 'Ana Paula', email: 'ana@pulso.com.br' };
    // Componente sem hooks: dá para renderizar a árvore direto, sem DOM.
    const tree = PlatformProfilePopover({ user, onOpenMyAccount, onSignOut });
    const markup = renderToStaticMarkup(tree);

    expect(markup.match(/role="menuitem"/g)).toHaveLength(2);
    expect(markup).toContain('>Ana Paula</strong>');
    expect(markup).toContain('>ana@pulso.com.br</span>');

    const buttons = collectButtons(tree);
    expect(buttons.map((button) => button.text)).toEqual(['Minha conta', 'Sair da conta']);

    buttons[0].onClick();
    expect(onOpenMyAccount).toHaveBeenCalledTimes(1);
    expect(onSignOut).not.toHaveBeenCalled();

    buttons[1].onClick();
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onOpenMyAccount).toHaveBeenCalledTimes(1);
  });
});

describe('contrato de tipos', () => {
  it('as respostas das rotas /api/platform/* cabem nos tipos declarados', () => {
    // GET /api/platform/tenants: exatamente o formato de PlatformTenantSummary.
    const tenant: PlatformTenant = {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'empresa-exemplo',
      name: 'Empresa Exemplo',
      operationalStatus: 'ACTIVE',
      segment: 'Consultoria',
      ownerWhatsapp: '+5511999999999',
      billingExempt: true,
      billingExemptChangedAt: '2026-12-01T12:00:00.000Z',
      billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
      whatsappConnected: true,
      whatsappState: 'attention',
      owner: { email: 'dono@empresa.com.br', displayName: 'Dono' },
      pendingOwnerInvite: null,
      activePlaybookVersion: 'v3',
      ai: { spentMicroUsd: 5_550_000, capMicroUsd: 10_000_000, capRevision: 2 },
    };
    expect(tenant.whatsappState).toBe('attention');

    // GET /api/platform/kapso-accounts: KapsoAccountSummary serializado.
    const account: PlatformKapsoAccount = {
      id: '22222222-2222-4222-8222-222222222222',
      label: 'Pulso Reserva 1',
      status: 'available',
      apiKeyLast4: '8aa6',
      tenantId: null,
      tenantName: null,
      phoneNumberId: null,
      createdAt: '2026-12-01T12:00:00.000Z',
      updatedAt: '2026-12-01T12:00:00.000Z',
    };
    expect(account.status).toBe('available');

    // GET /api/platform/whatsapp-connection-failures: { failures: [...] }.
    const failure: PlatformConnectionFailure = {
      id: '33333333-3333-4333-8333-333333333333',
      tenantId: tenant.id,
      companyName: 'Empresa Exemplo',
      createdAt: '2026-12-05T12:00:00.000Z',
      reason: 'portfolio_limit',
      params: { error: '100' },
    };
    expect(failure.reason).toBe('portfolio_limit');

    // GET /api/platform/alerts: platformAlertView (alertView + origem).
    const alert: PlatformAlert = {
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'reserve_empty',
      period: '2026-12',
      message: 'Reserva vazia',
      actionUrl: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      reason: null,
      tenantName: null,
      phoneLast4: null,
      kapsoAccountLabel: null,
    };
    expect(alert.kind).toBe('reserve_empty');

    // GET /api/platform/ai-budgets: PlatformAiBudgets.
    const budgets: PlatformAiBudgets = {
      month: '2026-12',
      totalSpentMicroUsd: 5_550_000,
      defaultCapMicroUsd: 10_000_000,
      tenants: [
        {
          tenantId: tenant.id,
          name: tenant.name,
          spentMicroUsd: 5_550_000,
          capMicroUsd: 10_000_000,
          capRevision: 2,
          percent: 55.5,
        },
      ],
    };
    expect(budgets.tenants[0]?.percent).toBe(55.5);
  });
});
