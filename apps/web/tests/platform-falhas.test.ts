import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConnectionFailureList,
  FALHAS_PAGE_META,
  FalhasLoadError,
  FalhasPage,
  OWNER_NOTICE_MESSAGES,
  OwnerNoticeModalContent,
  WhatsAppCheckList,
  badgeCountForFalhas,
  buildOwnerNoticeRequest,
  buildWhatsAppCheckRequest,
  connectionFailureParamLines,
  connectionFailureReasonLabel,
  connectionFailureUnknownReason,
  formatConnectionFailureDate,
  mapWhatsAppCheckResult,
  ownerNoticeDefaultMessage,
  ownerNoticeEmail,
  ownerNoticeSendErrorMessage,
  ownerNoticeSuccessMessage,
  ownerNoticeSubtitle,
  sendOwnerNotice,
  tenantsNeedingCheck,
  validateOwnerNoticeMessage,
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
    ai: { spentMicroUsd: 0, capMicroUsd: 10_000_000, capRevision: 1 },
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

describe('avisar o proprietário por e-mail pela Pulso', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** `apiFetch` lê `window.sessionStorage` (api.ts): o nó pede o stub. */
  function stubFetch(status: number, body: unknown) {
    const fetchMock = vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      dispatchEvent: vi.fn(() => true),
    });
    return fetchMock;
  }

  it('pré-preenche o caso "verificar conexão" com o texto do desenho', () => {
    expect(ownerNoticeDefaultMessage(tenant())).toBe(
      'Olá, Dono da Empresa! Aqui é o suporte da Pulso. Identificamos que a conexão do ' +
        'WhatsApp da Empresa Exemplo precisa ser verificada. Abra o painel em Perfil da ' +
        'empresa > WhatsApp e reconecte o número, se pedir.',
    );
    expect(ownerNoticeDefaultMessage(tenant({ whatsappState: 'disconnected' }))).toContain(
      'precisa ser verificada',
    );
  });

  it('pré-preenche o caso "WhatsApp não configurado" com o texto do QR code', () => {
    expect(ownerNoticeDefaultMessage(tenant({ whatsappState: 'never' }))).toBe(
      'Olá, Dono da Empresa! Aqui é o suporte da Pulso. O WhatsApp da Empresa Exemplo ' +
        'ainda não está conectado. Abra o painel em Perfil da empresa > WhatsApp e ' +
        'escaneie o QR code para a IA começar a atender.',
    );
  });

  it('sem nome do dono, saúda sem nome e o subtítulo mostra proprietário e empresa', () => {
    const invitee = tenant({
      owner: null,
      pendingOwnerInvite: {
        id: 'invite-1',
        email: 'convite@empresa.com.br',
        expiresAt: '2026-12-20T12:00:00.000Z',
        deliveryStatus: 'SENT',
      },
    });

    expect(ownerNoticeDefaultMessage(invitee).startsWith('Olá! Aqui é o suporte da Pulso.')).toBe(
      true,
    );
    expect(ownerNoticeSubtitle(invitee)).toBe('convite@empresa.com.br · Empresa Exemplo');
    expect(ownerNoticeSubtitle(tenant())).toBe('Dono da Empresa · Empresa Exemplo');
    expect(ownerNoticeEmail(invitee)).toBe('convite@empresa.com.br');
    expect(ownerNoticeEmail(tenant({ owner: null, pendingOwnerInvite: null }))).toBeNull();
  });

  it('mensagem vazia ou só espaços não envia: pede o texto antes', () => {
    expect(validateOwnerNoticeMessage('')).toBe('Escreva a mensagem antes de enviar.');
    expect(validateOwnerNoticeMessage('   \n ')).toBe(OWNER_NOTICE_MESSAGES.empty);
    expect(validateOwnerNoticeMessage('Reconecte o número, por favor.')).toBeUndefined();
  });

  it('monta o POST na rota do aviso com só a mensagem aparada e o requestId', () => {
    const request = buildOwnerNoticeRequest(
      '11111111-1111-4111-8111-111111111111',
      '  Olá!  ',
      '22222222-2222-4222-8222-222222222222',
    );

    expect(request.path).toBe(
      '/api/platform/tenants/11111111-1111-4111-8111-111111111111/owner-notice',
    );
    expect(request.init.method).toBe('POST');
    expect(JSON.parse(request.init.body as string)).toEqual({
      message: 'Olá!',
      requestId: '22222222-2222-4222-8222-222222222222',
    });
  });

  it('envia a mensagem editada e devolve o sucesso do servidor', async () => {
    const fetchMock = stubFetch(201, {
      sentAt: '2026-12-18T15:00:00.000Z',
      to: 'dono@empresa.com.br',
    });

    const result = await sendOwnerNotice(
      tenant().id,
      ' Texto editado pelo suporte. ',
      '33333333-3333-4333-8333-333333333333',
    );

    expect(result).toEqual({
      ok: true,
      sent: { sentAt: '2026-12-18T15:00:00.000Z', to: 'dono@empresa.com.br' },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${tenant().id}/owner-notice`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          message: 'Texto editado pelo suporte.',
          requestId: '33333333-3333-4333-8333-333333333333',
        }),
      }),
    );
  });

  it('traduz 409, 503 e os demais erros do envio para os textos do modal', async () => {
    expect(ownerNoticeSendErrorMessage(409, 'owner_notice_no_recipient')).toBe(
      'Esta empresa não tem proprietário com e-mail.',
    );
    expect(ownerNoticeSendErrorMessage(503, 'owner_notice_email_unavailable')).toBe(
      'O envio de e-mail não está configurado.',
    );
    expect(ownerNoticeSendErrorMessage(502, 'owner_notice_send_failed')).toBe(
      'Não foi possível enviar o aviso. Tente de novo.',
    );
    expect(ownerNoticeSendErrorMessage(500, null)).toBe(OWNER_NOTICE_MESSAGES.sendFailed);

    stubFetch(409, { error: 'owner_notice_no_recipient' });
    await expect(
      sendOwnerNotice(tenant().id, 'Olá!', '44444444-4444-4444-8444-444444444444'),
    ).resolves.toEqual({
      ok: false,
      error: 'Esta empresa não tem proprietário com e-mail.',
    });

    stubFetch(503, { error: 'owner_notice_email_unavailable' });
    await expect(
      sendOwnerNotice(tenant().id, 'Olá!', '44444444-4444-4444-8444-444444444444'),
    ).resolves.toEqual({
      ok: false,
      error: 'O envio de e-mail não está configurado.',
    });

    stubFetch(502, { error: 'owner_notice_send_failed' });
    await expect(
      sendOwnerNotice(tenant().id, 'Olá!', '44444444-4444-4444-8444-444444444444'),
    ).resolves.toEqual({
      ok: false,
      error: 'Não foi possível enviar o aviso. Tente de novo.',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    await expect(
      sendOwnerNotice(tenant().id, 'Olá!', '44444444-4444-4444-8444-444444444444'),
    ).resolves.toEqual({
      ok: false,
      error: 'Não foi possível enviar o aviso. Tente de novo.',
    });
  });

  it('o toast de sucesso diz o título e quem recebe o aviso', () => {
    expect(ownerNoticeSuccessMessage(tenant())).toBe(
      'Aviso enviado. Dono da Empresa recebe o aviso por e-mail.',
    );
  });

  it('o modal mostra título, subtítulo, Mensagem de 6 linhas pré-preenchida e a dica', () => {
    const company = tenant();
    const html = renderToStaticMarkup(
      createElement(OwnerNoticeModalContent, {
        tenant: company,
        message: ownerNoticeDefaultMessage(company),
      }),
    );

    expect(html).toContain('Avisar proprietário');
    expect(html).toContain('Dono da Empresa · Empresa Exemplo');
    expect(html).toContain('>Mensagem</label>');
    expect(html).toContain('rows="6"');
    expect(html).toContain('precisa ser verificada');
    expect(html).toContain('Vai por e-mail para o proprietário. Ajuste o texto se quiser.');
    expect(html).toContain('>Cancelar</button>');
    expect(html).toContain('Enviar aviso');
    expect(html).toContain('role="dialog"');
  });

  it('o modal mostra o erro de campo e o erro do envio sem fechar', () => {
    const company = tenant();
    const emptyHtml = renderToStaticMarkup(
      createElement(OwnerNoticeModalContent, {
        tenant: company,
        message: '',
        error: OWNER_NOTICE_MESSAGES.empty,
      }),
    );
    expect(emptyHtml).toContain('Escreva a mensagem antes de enviar.');
    expect(emptyHtml).toContain('role="alert"');

    const failedHtml = renderToStaticMarkup(
      createElement(OwnerNoticeModalContent, {
        tenant: company,
        message: 'Reconecte o número.',
        serverError: OWNER_NOTICE_MESSAGES.emailUnavailable,
      }),
    );
    expect(failedHtml).toContain('O envio de e-mail não está configurado.');
    expect(failedHtml).toContain('Reconecte o número.');
  });

  it('durante o envio, Enviar aviso fica desligado com o texto de envio', () => {
    const html = renderToStaticMarkup(
      createElement(OwnerNoticeModalContent, {
        tenant: tenant(),
        message: 'Reconecte o número.',
        submitting: true,
      }),
    );
    expect(html).toContain('Enviando…');
    const sendingIndex = html.indexOf('Enviando…');
    const buttonStart = html.lastIndexOf('<button', sendingIndex);
    expect(buttonStart).toBeGreaterThan(-1);
    expect(html.slice(buttonStart, sendingIndex)).toContain('disabled');
    expect(html).not.toContain('>Enviar aviso</button>');
  });
});

/* ---------- travessia da árvore (componente sem hooks, como nos modais) ---------- */

function collectButtonsOf(node: unknown): { text: string; onClick: (event: unknown) => void }[] {
  if (Array.isArray(node)) return node.flatMap((child) => collectButtonsOf(child));
  if (!node || typeof node !== 'object') return [];
  const element = node as { type?: unknown; props?: Record<string, unknown> };
  const children = element.props?.children;
  const list = Array.isArray(children) ? children : [children];
  // O `Button` do design system é componente: quem carrega o clique na árvore
  // sem renderizar é o elemento dele, com o mesmo `onClick` do botão final.
  const own =
    typeof element.props?.onClick === 'function'
      ? [
          {
            text: textOfNode(children),
            onClick: element.props.onClick as (event: unknown) => void,
          },
        ]
      : [];
  return [...own, ...list.flatMap((child) => collectButtonsOf(child))];
}

function textOfNode(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((child) => textOfNode(child)).join('');
  if (!node || typeof node !== 'object') return '';
  const element = node as { props?: Record<string, unknown> };
  const children = element.props?.children;
  const list = Array.isArray(children) ? children : [children];
  return list.map((child) => textOfNode(child)).join('');
}

function collectButtons(node: unknown) {
  return collectButtonsOf(node);
}

function findButton(buttons: { text: string; onClick: (event: unknown) => void }[], label: string) {
  const found = buttons.find((button) => button.text.includes(label));
  if (!found) throw new Error(`botão não encontrado: ${label}`);
  return found;
}

function fakeClickEvent() {
  return { stopPropagation: vi.fn(), preventDefault: vi.fn() };
}

describe('lista de empresas a verificar', () => {
  it('mostra nome, sub do desenho, botão Avisar proprietário e Verificar', () => {
    const onCheck = vi.fn();
    const onNotify = vi.fn();
    const html = renderToStaticMarkup(
      createElement(WhatsAppCheckList, { tenants: [tenant()], onCheck, onNotify }),
    );

    expect(html).toContain('Empresa Exemplo');
    expect(html).toContain('Número cadastrado · verificar conexão · Dono da Empresa');
    expect(html).toContain('Avisar proprietário');
    expect(html).toContain('>Verificar</button>');
    expect(html).toContain('data-variant="primary"');
    expect(html).not.toContain('href="mailto:');
  });

  it('clicar em Avisar proprietário abre o modal daquela empresa', () => {
    const onNotify = vi.fn();
    const company = tenant();
    const tree = WhatsAppCheckList({
      tenants: [company],
      onCheck: vi.fn(),
      onNotify,
    });
    const buttons = collectButtons(tree);
    findButton(buttons, 'Avisar proprietário').onClick(fakeClickEvent());
    expect(onNotify).toHaveBeenCalledWith(company);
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

    expect(html).not.toContain('href="mailto:');
    expect(html).toContain('Avisar proprietário');
    expect(html).toContain('disabled=""');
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
