import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  AddKapsoAccountModal,
  KAPSO_ACCOUNTS_PATH,
  KAPSO_ALERTS_PATH,
  KAPSO_API_ERROR_MESSAGES,
  KAPSO_PAGE_META,
  KapsoAccountsTable,
  KapsoAlertsList,
  KapsoAlertsTimeline,
  KapsoPage,
  KapsoReserveSummary,
  ReleaseKapsoAccountModal,
  buildCreateKapsoAccountRequest,
  buildDisableKapsoAccountRequest,
  buildReleaseKapsoAccountRequest,
  countAvailableKapsoAccounts,
  groupReserveAlertsByMonth,
  kapsoAlertKindLabel,
  kapsoAlertOrigin,
  kapsoErrorMessage,
  kapsoReleaseDescription,
  kapsoReserveSummary,
  readKapsoError,
  validateKapsoAccountInput,
} from '../src/platform-kapso';
import type { PlatformAlert, PlatformKapsoAccount } from '../src/platform-types';

function account(overrides: Partial<PlatformKapsoAccount> = {}): PlatformKapsoAccount {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    label: 'Pulso Reserva 1',
    status: 'available',
    apiKeyLast4: '8aa6',
    tenantId: null,
    tenantName: null,
    phoneNumberId: null,
    createdAt: '2026-12-11T12:00:00.000Z',
    updatedAt: '2026-12-11T12:00:00.000Z',
    ...overrides,
  };
}

function alert(overrides: Partial<PlatformAlert> = {}): PlatformAlert {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    kind: 'reserve_empty',
    period: '2026-12',
    message: 'Reserva vazia',
    actionUrl: null,
    createdAt: '2026-12-11T12:00:00.000Z',
    reason: null,
    tenantName: null,
    phoneLast4: null,
    kapsoAccountLabel: null,
    ...overrides,
  };
}

describe('KAPSO_PAGE_META', () => {
  it('traz título e subtítulo do desenho para o esqueleto', () => {
    expect(KAPSO_PAGE_META).toEqual({
      title: 'Contas Kapso',
      subtitle: 'Reserva de contas usadas para conectar o WhatsApp das empresas.',
    });
  });
});

describe('construtores de requisição (rotas atuais, como no legado)', () => {
  it('cadastro faz POST em /api/platform/kapso-accounts com nome e chave aparados', () => {
    expect(KAPSO_ACCOUNTS_PATH).toBe('/api/platform/kapso-accounts');
    const request = buildCreateKapsoAccountRequest('  Pulso Reserva 2  ', '  chave-nova-1234  ');
    expect(request.url).toBe('/api/platform/kapso-accounts');
    expect(request.init.method).toBe('POST');
    expect(request.init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(String(request.init.body))).toEqual({
      label: 'Pulso Reserva 2',
      apiKey: 'chave-nova-1234',
    });
  });

  it('desativar e liberar fazem POST nas sub-rotas da conta', () => {
    const disable = buildDisableKapsoAccountRequest('conta-1');
    expect(disable.url).toBe('/api/platform/kapso-accounts/conta-1/disable');
    expect(disable.init).toEqual({ method: 'POST' });

    const release = buildReleaseKapsoAccountRequest('conta-1');
    expect(release.url).toBe('/api/platform/kapso-accounts/conta-1/release');
    expect(release.init).toEqual({ method: 'POST' });
  });

  it('a lista de alertas usa a rota da plataforma', () => {
    expect(KAPSO_ALERTS_PATH).toBe('/api/platform/alerts');
  });
});

describe('mapa de erros do servidor', () => {
  it('mantém as nove mensagens atuais por código', () => {
    const expected: Record<string, string> = {
      invalid_kapso_account: 'Confira o nome da conta e a chave de API.',
      kapso_key_invalid:
        'A Kapso não aceitou esta chave de API. Confira a chave e tente novamente.',
      kapso_project_has_number:
        'Este projeto Kapso já tem um número conectado. Use um projeto sem número conectado.',
      kapso_unavailable: 'A Kapso está indisponível agora. Tente novamente em instantes.',
      kapso_not_configured:
        'O cadastro de contas Kapso não está configurado neste ambiente. Avise o responsável técnico.',
      platform_admin_required: 'Seu acesso não permite administrar contas Kapso.',
      kapso_account_not_found: 'Conta não encontrada. Atualize a lista.',
      kapso_account_in_use:
        'Esta conta está em uso por uma empresa. Libere a conta antes de desativá-la.',
      kapso_account_not_in_use: 'Esta conta não está em uso. Atualize a lista.',
    };
    expect(KAPSO_API_ERROR_MESSAGES).toEqual(expected);
    for (const [code, message] of Object.entries(expected)) {
      expect(kapsoErrorMessage(code, 'reserva'), code).toBe(message);
    }
  });

  it('código desconhecido ou ausente cai para o texto de reserva da ação', () => {
    expect(kapsoErrorMessage('codigo_novo', 'Não foi possível liberar a conta.')).toBe(
      'Não foi possível liberar a conta.',
    );
    expect(kapsoErrorMessage(null, 'reserva')).toBe('reserva');
    expect(kapsoErrorMessage(undefined, 'reserva')).toBe('reserva');
  });

  it('lê o código do corpo da resposta e traduz', async () => {
    const response = { json: async () => ({ error: 'kapso_project_has_number' }) };
    await expect(readKapsoError(response, 'reserva')).resolves.toBe(
      'Este projeto Kapso já tem um número conectado. Use um projeto sem número conectado.',
    );
  });

  it('corpo inválido ou sem código conhecido usa o texto de reserva', async () => {
    const broken = {
      json: async () => {
        throw new Error('sem json');
      },
    };
    await expect(readKapsoError(broken, 'reserva')).resolves.toBe('reserva');
    await expect(
      readKapsoError({ json: async () => ({ error: 'outro_erro' }) }, 'reserva'),
    ).resolves.toBe('reserva');
    await expect(readKapsoError({ json: async () => ({}) }, 'reserva')).resolves.toBe('reserva');
  });
});

describe('validação do cadastro', () => {
  const accounts = [account({ label: 'Pulso Reserva 1' })];

  it('reprova nome vazio, nome repetido e chave curta, nessa ordem', () => {
    expect(validateKapsoAccountInput('  ', 'chave-valida', accounts)).toBe(
      'Dê um nome para a conta.',
    );
    expect(validateKapsoAccountInput('pulso reserva 1', 'chave-valida', accounts)).toBe(
      'Já existe uma conta com esse nome.',
    );
    expect(validateKapsoAccountInput('Pulso Reserva 2', 'curta', accounts)).toBe(
      'Cole a chave de API completa.',
    );
  });

  it('aceita nome novo com chave completa', () => {
    expect(validateKapsoAccountInput('Pulso Reserva 2', '12345678', accounts)).toBeNull();
  });
});

describe('resumo da reserva', () => {
  it('conta só as contas disponíveis para o selo', () => {
    const accounts = [
      account({ id: 'a', status: 'available' }),
      account({ id: 'b', status: 'in_use', tenantName: 'Empresa A' }),
      account({ id: 'c', status: 'disabled' }),
      account({ id: 'd', status: 'available' }),
    ];
    expect(countAvailableKapsoAccounts(accounts)).toBe(2);
  });

  it('0 livres: faixa de perigo com o texto do desenho', () => {
    const summary = kapsoReserveSummary([
      account({ id: 'a', status: 'in_use', tenantName: 'Empresa A' }),
    ]);
    expect(summary).toMatchObject({ available: 0, inUse: 1, total: 1, tone: 'danger' });
    expect(summary.badge).toBe('Reserva vazia');
    expect(summary.message).toBe(
      'Novas empresas não conseguem conectar o WhatsApp. Adicione uma conta para liberar novos cadastros.',
    );
  });

  it('1 livre: faixa de atenção avisando a última conta', () => {
    const summary = kapsoReserveSummary([account({ id: 'a' })]);
    expect(summary.tone).toBe('warning');
    expect(summary.badge).toBe('Só 1 conta disponível');
    expect(summary.message).toBe(
      'A próxima empresa que conectar o WhatsApp usa a última conta. Cadastre mais antes que acabe.',
    );
  });

  it('2 ou mais livres: reserva em dia com a contagem', () => {
    const summary = kapsoReserveSummary([account({ id: 'a' }), account({ id: 'b' })]);
    expect(summary.tone).toBe('success');
    expect(summary.badge).toBe('Reserva em dia');
    expect(summary.message).toBe(
      '2 contas prontas para as próximas empresas que conectarem o WhatsApp.',
    );
  });
});

describe('resumo renderizado', () => {
  it('mostra número grande, selo, slots por conta e legenda', () => {
    const html = renderToStaticMarkup(
      createElement(KapsoReserveSummary, {
        accounts: [
          account({ id: 'a', label: 'Livre 1', status: 'available' }),
          account({ id: 'b', label: 'Em Uso 1', status: 'in_use', tenantName: 'Empresa A' }),
          account({ id: 'c', label: 'Antiga', status: 'disabled' }),
        ],
        onAdd: vi.fn(),
      }),
    );
    expect(html).toContain('pa-reserve');
    expect(html).toContain('>1</strong>');
    expect(html).toContain('>disponível</span>');
    expect(html).toContain('Só 1 conta disponível');
    expect(html).toContain('title="Em Uso 1 · em uso por Empresa A"');
    expect(html).toContain('title="Antiga · desativada"');
    expect(html).toContain('aria-label="Adicionar conta Kapso"');
    expect(html).toContain('1 em uso · 1 livre · 3 no total');
  });

  it('sem contas, o slot de adicionar continua disponível', () => {
    const html = renderToStaticMarkup(
      createElement(KapsoReserveSummary, { accounts: [], onAdd: vi.fn() }),
    );
    expect(html).toContain('0 em uso · 0 livres · 0 no total');
    expect(html).toContain('Reserva vazia');
  });
});

describe('tabela de contas', () => {
  function tableHtml(accounts: PlatformKapsoAccount[]) {
    return renderToStaticMarkup(
      createElement(KapsoAccountsTable, {
        accounts,
        busyAccountId: null,
        onRelease: vi.fn(),
        onDisable: vi.fn(),
      }),
    );
  }

  it('conta em uso mostra Em uso, empresa, chave e Liberar conta', () => {
    const html = tableHtml([
      account({
        label: 'Teste Conta 1',
        status: 'in_use',
        tenantName: 'Blessing Consultoria',
        apiKeyLast4: 'd257',
      }),
    ]);
    expect(html).toContain('Teste Conta 1');
    expect(html).toContain('>Em uso</span>');
    expect(html).toContain('•••• d257');
    expect(html).toContain('Blessing Consultoria');
    expect(html).toContain('11/12/2026');
    expect(html).toContain('aria-label="Liberar conta Teste Conta 1"');
    expect(html).toContain('>Liberar conta</button>');
    expect(html).not.toContain('Desativar conta');
  });

  it('conta livre mostra Disponível, "Livre para a próxima empresa" e Desativar (D6)', () => {
    const html = tableHtml([account({ label: 'Pulso Reserva 1', status: 'available' })]);
    expect(html).toContain('>Disponível</span>');
    expect(html).toContain('Livre para a próxima empresa');
    expect(html).toContain('aria-label="Desativar conta Pulso Reserva 1"');
    expect(html).toContain('>Desativar conta</button>');
    expect(html).not.toContain('Liberar conta');
  });

  it('conta desativada mostra o selo Desativada e nenhuma ação', () => {
    const html = tableHtml([account({ label: 'Antiga 1', status: 'disabled' })]);
    expect(html).toContain('>Desativada</span>');
    expect(html).toContain('Sem empresa');
    expect(html).not.toContain('Desativar conta');
    expect(html).not.toContain('Liberar conta');
  });

  it('sem contas, mostra o estado vazio do desenho', () => {
    const html = tableHtml([]);
    expect(html).toContain('Nenhuma conta cadastrada');
    expect(html).toContain('Adicione a primeira conta para as empresas conectarem o WhatsApp.');
  });

  it('conta ocupada sem nome da empresa cai para "Empresa vinculada"', () => {
    const html = tableHtml([account({ status: 'in_use', tenantName: null })]);
    expect(html).toContain('Empresa vinculada');
  });
});

describe('confirmar liberar', () => {
  const used = account({
    label: 'Teste Conta 1',
    status: 'in_use',
    tenantName: 'Blessing Consultoria',
  });

  it('o texto diz que volta à reserva e que o WhatsApp será desconectado', () => {
    expect(kapsoReleaseDescription(used)).toBe(
      'A conta deixa de estar ligada à Blessing Consultoria e volta para a reserva, disponível para outra empresa. O número de WhatsApp da empresa será desconectado na Kapso.',
    );
  });

  it('o modal tem Cancelar e Liberar conta, sem nenhuma volta atrás oferecida', () => {
    const html = renderToStaticMarkup(
      createElement(ReleaseKapsoAccountModal, {
        account: used,
        busy: false,
        error: '',
        onClose: vi.fn(),
        onConfirm: vi.fn(),
      }),
    );
    expect(html).toContain('Liberar Teste Conta 1?');
    expect(html).toContain('será desconectado na Kapso');
    expect(html).toContain('>Cancelar</button>');
    expect(html).toContain('>Liberar conta</button>');
    expect(html).not.toContain('Desfazer');
  });

  it('erro do servidor aparece dentro do modal', () => {
    const html = renderToStaticMarkup(
      createElement(ReleaseKapsoAccountModal, {
        account: used,
        busy: false,
        error: 'A Kapso está indisponível agora. Tente novamente em instantes.',
        onClose: vi.fn(),
        onConfirm: vi.fn(),
      }),
    );
    expect(html).toContain('A Kapso está indisponível agora. Tente novamente em instantes.');
    expect(html).toContain('role="alert"');
  });
});

describe('modal adicionar conta', () => {
  it('mostra campos, dica, aviso da chave única e o olho de mostrar/esconder', () => {
    const html = renderToStaticMarkup(
      createElement(AddKapsoAccountModal, {
        accounts: [],
        onClose: vi.fn(),
        onCreate: vi.fn(async () => ({ ok: true, account: account() })),
      }),
    );
    expect(html).toContain('Adicionar conta Kapso');
    expect(html).toContain('A conta entra na reserva e fica pronta para a próxima empresa.');
    expect(html).toContain('>Nome da conta</span>');
    expect(html).toContain('placeholder="Ex.: Pulso Reserva 2"');
    expect(html).toContain('Só para vocês identificarem a conta aqui.');
    expect(html).toContain('>Chave de API</span>');
    expect(html).toContain('aria-label="Mostrar a chave"');
    expect(html).toContain('A chave aparece só agora');
    expect(html).toContain(
      'Ela é enviada uma única vez e nunca volta a ser exibida. Depois de cadastrar, só os quatro últimos caracteres aparecem.',
    );
    expect(html).toContain('>Cancelar</button>');
    expect(html).toContain('>Cadastrar conta</button>');
  });
});

describe('alertas: agrupamento da timeline', () => {
  it('filtra só reserve_low/reserve_empty e agrupa por mês, mais recente primeiro', () => {
    const groups = groupReserveAlertsByMonth([
      alert({ id: '1', kind: 'reserve_low', period: '2026-11' }),
      alert({ id: '2', kind: 'account_message_limit', period: '2026-12' }),
      alert({ id: '3', kind: 'reserve_empty', period: '2026-12' }),
      alert({ id: '4', kind: 'reserve_low', period: '2026-12' }),
      alert({ id: '5', kind: 'connection_down', period: '2026-12' }),
    ]);
    expect(groups.map((group) => group.label)).toEqual(['12/2026', '11/2026']);
    expect(groups[0].items.map((item) => item.id)).toEqual(['3', '4']);
    expect(groups[1].items.map((item) => item.id)).toEqual(['1']);
  });

  it('sem alertas da reserva, nenhum grupo', () => {
    expect(groupReserveAlertsByMonth([alert({ kind: 'connection_attention' })])).toEqual([]);
    expect(groupReserveAlertsByMonth([])).toEqual([]);
  });
});

describe('timeline renderizada', () => {
  it('mostra título, texto do servidor (ou o texto padrão), mês e data', () => {
    const html = renderToStaticMarkup(
      createElement(KapsoAlertsTimeline, {
        alerts: [
          alert({
            id: '1',
            kind: 'reserve_low',
            message: 'A reserva tinha apenas 1 conta disponível.',
          }),
          alert({ id: '2', kind: 'reserve_empty', message: '' }),
          alert({ id: '3', kind: 'account_message_limit', message: 'não entra aqui' }),
        ],
      }),
    );
    expect(html).toContain('Histórico de alertas');
    expect(html).toContain('2 alertas da reserva');
    expect(html).toContain('12/2026');
    expect(html).toContain('Reserva com 1 conta');
    expect(html).toContain('A reserva tinha apenas 1 conta disponível.');
    expect(html).toContain('Reserva vazia');
    expect(html).toContain('Novas empresas não conseguiam conectar o WhatsApp.');
    expect(html).not.toContain('não entra aqui');
  });

  it('carregando e vazio têm estado próprio', () => {
    const loading = renderToStaticMarkup(createElement(KapsoAlertsTimeline, { alerts: null }));
    expect(loading).toContain('Carregando alertas…');
    const empty = renderToStaticMarkup(createElement(KapsoAlertsTimeline, { alerts: [] }));
    expect(empty).toContain('Nenhum alerta da reserva.');
    expect(empty).toContain('0 alertas da reserva');
  });
});

describe('lista completa de alertas (D7)', () => {
  it('mantém os rótulos atuais, inclusive conta com 1.600 mensagens', () => {
    expect(kapsoAlertKindLabel('account_message_limit')).toBe('Conta com 1.600 mensagens');
    expect(kapsoAlertKindLabel('connection_attention')).toBe('WhatsApp com atenção');
    expect(kapsoAlertKindLabel('connection_down')).toBe('WhatsApp desconectado');
    expect(kapsoAlertKindLabel('reserve_low')).toBe('Reserva com 1 conta');
    expect(kapsoAlertKindLabel('reserve_empty')).toBe('Reserva vazia');
    expect(kapsoAlertKindLabel('ai_budget_warn80')).toBe('Crédito da IA acabando');
    expect(kapsoAlertKindLabel('ai_budget_limit')).toBe('IA parada por falta de crédito');
    expect(kapsoAlertKindLabel('ai_paused')).toBe('Alerta');
  });

  it('monta a origem com empresa, número final e conta', () => {
    expect(
      kapsoAlertOrigin(
        alert({ tenantName: 'Empresa A', phoneLast4: '1234', kapsoAccountLabel: 'Reserva 1' }),
      ),
    ).toBe('Empresa: Empresa A · Número: final 1234 · Conta: Reserva 1');
    expect(kapsoAlertOrigin(alert())).toBe('');
  });

  it('mostra mensagem, motivo com passo, origem, mês e data criada', () => {
    const html = renderToStaticMarkup(
      createElement(KapsoAlertsList, {
        failed: false,
        alerts: [
          alert({
            kind: 'connection_down',
            message: 'O WhatsApp da empresa caiu.',
            reason: {
              code: 'session_logged_out',
              title: 'Sessão encerrada',
              step: 'Escaneie o QR code de novo.',
            },
            tenantName: 'Empresa A',
            phoneLast4: '9876',
            kapsoAccountLabel: 'Reserva 1',
          }),
          alert({
            id: 'b',
            kind: 'account_message_limit',
            message: 'A conta atingiu o limite mensal.',
          }),
        ],
      }),
    );
    expect(html).toContain('WhatsApp desconectado');
    expect(html).toContain('O WhatsApp da empresa caiu.');
    expect(html).toContain('Sessão encerrada · Escaneie o QR code de novo.');
    expect(html).toContain('Empresa: Empresa A · Número: final 9876 · Conta: Reserva 1');
    expect(html).toContain('Mês 12/2026 · Criado em 11/12/2026');
    expect(html).toContain('Conta com 1.600 mensagens');
    expect(html).toContain('A conta atingiu o limite mensal.');
  });

  it('erro, carregando e vazio seguem os textos atuais', () => {
    const failed = renderToStaticMarkup(
      createElement(KapsoAlertsList, { alerts: null, failed: true }),
    );
    expect(failed).toContain('Não foi possível carregar os alertas. Tente novamente.');
    expect(failed).toContain('role="alert"');

    const loading = renderToStaticMarkup(
      createElement(KapsoAlertsList, { alerts: null, failed: false }),
    );
    expect(loading).toContain('Carregando alertas…');

    const empty = renderToStaticMarkup(
      createElement(KapsoAlertsList, { alerts: [], failed: false }),
    );
    expect(empty).toContain('Nenhum alerta aberto.');
  });
});

describe('KapsoPage', () => {
  it('nasce carregando, com a ação de adicionar no topo do miolo', () => {
    const onBadgeChange = vi.fn();
    const html = renderToStaticMarkup(createElement(KapsoPage, { onBadgeChange }));
    expect(html).toContain('Carregando contas Kapso…');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('>Adicionar conta</button>');
    expect(html).toContain('Histórico de alertas');
    // O efeito de montagem não roda na renderização estática: nenhum selo ainda.
    expect(onBadgeChange).not.toHaveBeenCalled();
  });
});
