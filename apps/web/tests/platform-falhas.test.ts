import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ConnectionFailureList,
  FALHAS_PAGE_META,
  FalhasLoadError,
  FalhasPage,
  WhatsAppCheckList,
  badgeCountForFalhas,
  buildOwnerMailto,
  buildWhatsAppCheckRequest,
  connectionFailureParamLines,
  connectionFailureReasonLabel,
  connectionFailureUnknownReason,
  formatConnectionFailureDate,
  mapWhatsAppCheckResult,
  ownerNoticeBody,
  ownerNoticeSubject,
  tenantsNeedingCheck,
  type PlatformConnectionFailure,
  type PlatformWhatsAppCheckResult,
} from '../src/platform-falhas.js';
import type { PlatformTenant } from '../src/platform-types.js';

function failure(overrides: Partial<PlatformConnectionFailure> = {}): PlatformConnectionFailure {
  return {
    id: 'failure-1',
    tenantId: '60606060-6060-4060-8060-606060606060',
    companyName: 'Empresa Exemplo',
    createdAt: '2026-11-20T18:42:00.000Z',
    reason: 'portfolio_limit',
    params: { error_subcode: '1690114' },
    ...overrides,
  };
}

function tenant(overrides: Partial<PlatformTenant> = {}): PlatformTenant {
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
    whatsappConnected: true,
    whatsappState: 'attention',
    owner: { email: 'dono@empresa.com.br', displayName: 'Dono da Empresa' },
    pendingOwnerInvite: null,
    activePlaybookVersion: 'v3',
    ...overrides,
  };
}

describe('motivo da falha de conexão', () => {
  it('traduz os três motivos reconhecidos pelo servidor', () => {
    expect(connectionFailureReasonLabel('portfolio_limit')).toBe('Limite de portfólios na Meta');
    expect(connectionFailureReasonLabel('number_registered')).toBe(
      'Número ligado a outra API ou provedor',
    );
    expect(connectionFailureReasonLabel('restricted_account')).toBe('Conta ou portfólio restrito');
  });

  it('mostra "Não informado" quando o servidor não reconheceu o motivo', () => {
    expect(connectionFailureReasonLabel(null)).toBe(connectionFailureUnknownReason);
    expect(connectionFailureReasonLabel('motivo_novo')).toBe(connectionFailureUnknownReason);
    expect(connectionFailureUnknownReason).toBe('Não informado');
  });
});

describe('data da falha de conexão', () => {
  it('mostra dia, mês, ano, hora e minuto no formato do painel', () => {
    expect(formatConnectionFailureDate('2026-11-20T18:42:00.000Z')).toMatch(
      /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/,
    );
  });

  it('não inventa data quando o valor não é uma data', () => {
    expect(formatConnectionFailureDate('ontem')).toBe('Data não informada');
  });
});

describe('parâmetros da falha de conexão', () => {
  it('lista chave e valor em ordem estável', () => {
    expect(
      connectionFailureParamLines({ error_message: 'Limite', error_subcode: '1690114' }),
    ).toEqual(['error_message: Limite', 'error_subcode: 1690114']);
    expect(connectionFailureParamLines({})).toEqual([]);
  });
});

describe('lista de conexões com falha', () => {
  function markup(failures: PlatformConnectionFailure[]) {
    return renderToStaticMarkup(createElement(ConnectionFailureList, { failures }));
  }

  it('mostra empresa, quando e motivo, com os parâmetros recolhidos', () => {
    const html = markup([failure()]);

    expect(html).toContain('Empresa Exemplo');
    expect(html).toContain('Limite de portfólios na Meta');
    expect(html).toMatch(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    expect(html).toContain('<details>');
    expect(html).toContain('Ver parâmetros');
    expect(html).toContain('error_subcode: 1690114');
  });

  it('escreve os parâmetros como texto, nunca como HTML', () => {
    const html = markup([failure({ params: { error_message: '<img src=x onerror="alert(1)">' } })]);

    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).not.toContain('<img');
  });

  it('mostra "Não informado" quando não há motivo e avisa quando não há parâmetros', () => {
    const html = markup([failure({ reason: null, params: {} })]);

    expect(html).toContain('Não informado');
    expect(html).toContain('Nenhum parâmetro recebido.');
  });

  it('sem falhas, mostra o estado vazio', () => {
    expect(markup([])).toContain('Nenhuma falha de conexão registrada.');
  });
});

describe('metadados da página', () => {
  it('traz o título e o subtítulo do desenho', () => {
    expect(FALHAS_PAGE_META.title).toBe('Conexões com falha');
    expect(FALHAS_PAGE_META.subtitle).toBe(
      'Números cadastrados que precisam de verificação. Enquanto não conectam, a IA dessas empresas não responde.',
    );
  });
});

describe('empresas a verificar', () => {
  it('filtra só attention e disconnected', () => {
    const connected = tenant({ id: 'a', whatsappState: 'connected' });
    const attention = tenant({ id: 'b', whatsappState: 'attention' });
    const disconnected = tenant({ id: 'c', whatsappState: 'disconnected' });
    const never = tenant({ id: 'd', whatsappState: 'never' });

    expect(tenantsNeedingCheck([connected, attention, disconnected, never])).toEqual([
      attention,
      disconnected,
    ]);
    expect(tenantsNeedingCheck([])).toEqual([]);
  });

  it('o selo soma empresas a verificar e registros abertos', () => {
    expect(badgeCountForFalhas(2, 3)).toBe(5);
    expect(badgeCountForFalhas(0, 0)).toBe(0);
  });
});

describe('verificação do WhatsApp', () => {
  it('monta o POST na rota real da empresa', () => {
    const request = buildWhatsAppCheckRequest('11111111-1111-4111-8111-111111111111');

    expect(request.path).toBe(
      '/api/platform/tenants/11111111-1111-4111-8111-111111111111/whatsapp/check',
    );
    expect(request.init.method).toBe('POST');
  });

  it('aplica o resultado à linha sem mexer nos outros campos', () => {
    const before = tenant();
    const result: PlatformWhatsAppCheckResult = {
      whatsappState: 'connected',
      whatsappConnected: true,
      checkedAt: '2026-12-17T12:00:00.000Z',
    };

    const after = mapWhatsAppCheckResult(before, result);

    expect(after).not.toBe(before);
    expect(after.whatsappState).toBe('connected');
    expect(after.whatsappConnected).toBe(true);
    expect(after.id).toBe(before.id);
    expect(after.name).toBe(before.name);
    expect(after.owner).toEqual(before.owner);
    expect(before.whatsappState).toBe('attention');
  });

  it('mantém o estado quando a sonda ainda encontra problema', () => {
    const after = mapWhatsAppCheckResult(tenant(), {
      whatsappState: 'attention',
      whatsappConnected: true,
      checkedAt: null,
    });

    expect(after.whatsappState).toBe('attention');
  });
});

describe('avisar o proprietário por e-mail (mailto)', () => {
  it('monta o mailto com assunto e corpo codificados do desenho', () => {
    const company = tenant();
    const expectedSubject = 'WhatsApp da Empresa Exemplo precisa de verificação';
    const expectedBody =
      'Olá, Dono da Empresa! Aqui é o suporte da Pulso. Identificamos que a conexão do ' +
      'WhatsApp da Empresa Exemplo precisa ser verificada. Abra o painel em Perfil da ' +
      'empresa > WhatsApp e reconecte o número, se pedir.';

    expect(ownerNoticeSubject(company)).toBe(expectedSubject);
    expect(ownerNoticeBody(company)).toBe(expectedBody);
    expect(buildOwnerMailto(company)).toBe(
      `mailto:${encodeURIComponent('dono@empresa.com.br')}?subject=${encodeURIComponent(expectedSubject)}` +
        `&body=${encodeURIComponent(expectedBody)}`,
    );
  });

  it('codifica acentos, espaços e quebras para o link abrir certo', () => {
    const mailto = buildOwnerMailto(tenant()) ?? '';

    expect(mailto).toContain('Ol%C3%A1');
    expect(mailto).not.toContain(' ');
    expect(decodeURIComponent(mailto.split('&body=')[1])).toContain('Perfil da empresa');
  });

  it('codifica o e-mail: "+" e "?" não viram separadores do mailto', () => {
    const email = 'dono+tag?assunto@empresa.com.br';
    const company = tenant({ owner: { email, displayName: 'Dono' } });
    const mailto = buildOwnerMailto(company) ?? '';

    expect(mailto.startsWith(`mailto:${encodeURIComponent(email)}?subject=`)).toBe(true);
    expect(mailto).not.toContain('dono+tag');
    expect(mailto.slice('mailto:'.length, mailto.indexOf('?subject='))).not.toContain('?');
    expect(mailto.match(/\?/g)).toHaveLength(1);
  });

  it('sem proprietário ativo, usa o e-mail do convite pendente', () => {
    const invitee = tenant({
      owner: null,
      pendingOwnerInvite: {
        id: 'invite-1',
        email: 'convite@empresa.com.br',
        expiresAt: '2026-12-20T12:00:00.000Z',
        deliveryStatus: 'SENT',
      },
    });

    expect(buildOwnerMailto(invitee)).toContain(
      `mailto:${encodeURIComponent('convite@empresa.com.br')}?`,
    );
  });

  it('sem e-mail conhecido, não monta link', () => {
    expect(buildOwnerMailto(tenant({ owner: null, pendingOwnerInvite: null }))).toBeNull();
  });
});

describe('lista de empresas a verificar', () => {
  it('mostra nome, sub do desenho, mailto codificado e Verificar', () => {
    const onCheck = vi.fn();
    const html = renderToStaticMarkup(
      createElement(WhatsAppCheckList, { tenants: [tenant()], onCheck }),
    );

    expect(html).toContain('Empresa Exemplo');
    expect(html).toContain('Número cadastrado · verificar conexão · Dono da Empresa');
    expect(html).toContain(`mailto:${encodeURIComponent('dono@empresa.com.br')}?subject=`);
    expect(html).toContain('Avisar proprietário');
    expect(html).toContain('>Verificar</button>');
    expect(html).toContain('data-variant="primary"');
  });

  it('enquanto verifica, o botão vira spinner e desliga', () => {
    const company = tenant();
    const html = renderToStaticMarkup(
      createElement(WhatsAppCheckList, {
        tenants: [company],
        checkingIds: [company.id],
        onCheck: vi.fn(),
      }),
    );

    expect(html).toContain('pa-spinner-s');
    expect(html).toContain('Verificando…');
    expect(html).toContain('disabled=""');
  });

  it('sem e-mail do proprietário, Avisar fica desabilitado', () => {
    const html = renderToStaticMarkup(
      createElement(WhatsAppCheckList, {
        tenants: [tenant({ owner: null, pendingOwnerInvite: null })],
        onCheck: vi.fn(),
      }),
    );

    expect(html).not.toContain('mailto:');
    expect(html).toContain('Avisar proprietário');
  });
});

describe('estados da página', () => {
  it('carregando mostra os dois carregamentos', () => {
    const html = renderToStaticMarkup(createElement(FalhasPage, {}));

    expect(html).toContain('Carregando empresas…');
    expect(html).toContain('Carregando falhas de conexão…');
    expect(html).toContain('pa-skeleton');
    expect(html).toContain('Registros de falha de conexão');
  });

  it('erro de carga mostra a mensagem atual e Tentar de novo', () => {
    const html = renderToStaticMarkup(
      createElement(FalhasLoadError, {
        message: 'Não foi possível carregar as falhas de conexão.',
        onRetry: vi.fn(),
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Não foi possível carregar as falhas de conexão.');
    expect(html).toContain('Tentar de novo');
  });
});
