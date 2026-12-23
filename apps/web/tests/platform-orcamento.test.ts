import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetchMock = vi.hoisted(() => vi.fn());
vi.mock('../src/api.js', () => ({ apiFetch: apiFetchMock }));

import {
  ORCAMENTO_PAGE_META,
  OrcamentoPage,
  OrcamentoPageContent,
  aiBudgetPercent,
  aiBudgetTone,
  countAiCapAttention,
  formatUsdMicroUsd,
  loadPlatformAiBudgets,
  loadPlatformAiCreditAlerts,
  parseUsdInput,
  setPlatformDefaultAiCap,
  setPlatformTenantAiCap,
  usdInputValue,
  type OrcamentoPageContentProps,
} from '../src/platform-orcamento';
import type {
  PlatformAiBudgets,
  PlatformAiBudgetTenant,
  PlatformAlert,
  PlatformTenant,
} from '../src/platform-types';

/* ---------- travessia da árvore (componente sem hooks, como no legado) ---------- */

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((child) => textOf(child)).join('');
  if (!isValidElement(node)) return '';
  const children = (node.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  return list.map((child) => textOf(child)).join('');
}

function collectByType(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child) => collectByType(child, type));
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  const children = (element.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  const own = element.type === type ? [element] : [];
  return [...own, ...list.flatMap((child) => collectByType(child, type))];
}

type Clickable = { text: string; ariaLabel?: string; onClick: (event: unknown) => void };

function collectButtons(node: ReactNode): Clickable[] {
  return collectByType(node, 'button').map((element) => ({
    text: textOf(element),
    ariaLabel: element.props['aria-label'] as string | undefined,
    onClick: element.props.onClick as (event: unknown) => void,
  }));
}

function fakeClickEvent() {
  return { stopPropagation: vi.fn(), preventDefault: vi.fn() };
}

function findButton(buttons: Clickable[], label: string, byAria = false): Clickable {
  const found = buttons.find((button) =>
    byAria ? button.ariaLabel === label : button.text.includes(label),
  );
  if (!found) throw new Error(`botão não encontrado: ${label}`);
  return found;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

/* ---------- fixtures ---------- */

const robinson: PlatformAiBudgetTenant = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  name: 'Robinson',
  spentMicroUsd: 8_500_000,
  capMicroUsd: 10_000_000,
  capRevision: 2,
  percent: 85,
};
const outro: PlatformAiBudgetTenant = {
  tenantId: '22222222-2222-4222-8222-222222222222',
  name: 'Outro',
  spentMicroUsd: 2_000_000,
  capMicroUsd: 10_000_000,
  capRevision: 1,
  percent: 20,
};
const semTeto: PlatformAiBudgetTenant = {
  tenantId: '33333333-3333-4333-8333-333333333333',
  name: 'Sem Teto',
  spentMicroUsd: 1_230_000,
  capMicroUsd: null,
  capRevision: 4,
  percent: null,
};
const noTeto: PlatformAiBudgetTenant = {
  tenantId: '44444444-4444-4444-8444-444444444444',
  name: 'Estourada',
  spentMicroUsd: 10_000_000,
  capMicroUsd: 10_000_000,
  capRevision: 1,
  percent: 100,
};

const budgets: PlatformAiBudgets = {
  month: '2026-12',
  totalSpentMicroUsd: 21_730_000,
  defaultCapMicroUsd: 10_000_000,
  tenants: [robinson, outro, semTeto, noTeto],
};

function contentProps(
  overrides: Partial<OrcamentoPageContentProps> = {},
): OrcamentoPageContentProps {
  return {
    budgets,
    onEditCapStart: vi.fn(),
    onCapDraftChange: vi.fn(),
    onCapCancel: vi.fn(),
    onCapSaved: vi.fn(),
    onCapConflict: vi.fn(),
    onCapError: vi.fn(),
    onDefaultCapEditStart: vi.fn(),
    onDefaultCapDraftChange: vi.fn(),
    onDefaultCapCancel: vi.fn(),
    onDefaultCapSaved: vi.fn(),
    onDefaultCapError: vi.fn(),
    onSetBusy: vi.fn(),
    ...overrides,
  };
}

function contentTree(overrides: Partial<OrcamentoPageContentProps> = {}) {
  const props = contentProps(overrides);
  return { props, tree: OrcamentoPageContent(props) };
}

describe('dinheiro e percentual', () => {
  it('formata micro-US$ como US$ pt-BR com duas casas', () => {
    expect(formatUsdMicroUsd(0)).toBe('US$ 0,00');
    expect(formatUsdMicroUsd(1_230_000)).toBe('US$ 1,23');
    expect(formatUsdMicroUsd(1_234_560_000)).toBe('US$ 1.234,56');
    expect(usdInputValue(10_000_000)).toBe('10,00');
  });

  it('converte o digitado para micro-US$, vazio é sem teto e o resto é inválido', () => {
    expect(parseUsdInput('12,34')).toEqual({ ok: true, capMicroUsd: 12_340_000 });
    expect(parseUsdInput('12.34')).toEqual({ ok: true, capMicroUsd: 12_340_000 });
    expect(parseUsdInput('1.234,56')).toEqual({ ok: true, capMicroUsd: 1_234_560_000 });
    expect(parseUsdInput(' US$ 7,5 ')).toEqual({ ok: true, capMicroUsd: 7_500_000 });
    expect(parseUsdInput('')).toEqual({ ok: true, capMicroUsd: null });
    expect(parseUsdInput('   ')).toEqual({ ok: true, capMicroUsd: null });
    expect(parseUsdInput('abc')).toEqual({ ok: false });
    expect(parseUsdInput('-1')).toEqual({ ok: false });
    expect(parseUsdInput('1,2,3')).toEqual({ ok: false });
  });

  it('percentual espelha o servidor e o tom muda aos 80% e no teto', () => {
    expect(aiBudgetPercent(8_500_000, 10_000_000)).toBe(85);
    expect(aiBudgetPercent(1, 3)).toBe(33.3);
    expect(aiBudgetPercent(5, null)).toBeNull();
    expect(aiBudgetPercent(5, 0)).toBe(100);
    expect(aiBudgetTone(79.9)).toBe('normal');
    expect(aiBudgetTone(80)).toBe('warning');
    expect(aiBudgetTone(100)).toBe('danger');
    expect(aiBudgetTone(null)).toBe('none');
  });

  it('countAiCapAttention conta só quem tem teto e está em 80% ou mais', () => {
    const tenant = (ai: PlatformTenant['ai']): PlatformTenant =>
      ({
        ai,
      }) as PlatformTenant;
    expect(
      countAiCapAttention([
        tenant({ spentMicroUsd: 8_000_000, capMicroUsd: 10_000_000, capRevision: 1 }),
        tenant({ spentMicroUsd: 7_900_000, capMicroUsd: 10_000_000, capRevision: 1 }),
        tenant({ spentMicroUsd: 99_000_000, capMicroUsd: null, capRevision: 1 }),
        tenant({ spentMicroUsd: 0, capMicroUsd: 0, capRevision: 1 }),
      ]),
    ).toBe(2);
  });
});

describe('chamadas reais', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  it('loadPlatformAiBudgets lê /api/platform/ai-budgets e falha vira null', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => budgets });
    await expect(loadPlatformAiBudgets()).resolves.toEqual(budgets);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/platform/ai-budgets');

    apiFetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    await expect(loadPlatformAiBudgets()).resolves.toBeNull();
    apiFetchMock.mockRejectedValue(new Error('sem rede'));
    await expect(loadPlatformAiBudgets()).resolves.toBeNull();
  });

  it('setPlatformTenantAiCap posta valor e revisão e distingue 409/400', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ tenantId: robinson.tenantId, capMicroUsd: 12_340_000, capRevision: 3 }),
    });
    await expect(setPlatformTenantAiCap(robinson.tenantId, 12_340_000, 2)).resolves.toEqual({
      status: 'ok',
      tenantId: robinson.tenantId,
      capMicroUsd: 12_340_000,
      capRevision: 3,
    });
    expect(apiFetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${robinson.tenantId}/ai-cap`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ capMicroUsd: 12_340_000, revision: 2 }),
      }),
    );

    apiFetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({}) });
    await expect(setPlatformTenantAiCap(robinson.tenantId, null, 2)).resolves.toEqual({
      status: 'conflict',
    });
    apiFetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({}) });
    await expect(setPlatformTenantAiCap(robinson.tenantId, -1, 2)).resolves.toEqual({
      status: 'invalid',
    });
  });

  it('setPlatformDefaultAiCap posta o valor e distingue 400', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ defaultCapMicroUsd: 15_000_000 }),
    });
    await expect(setPlatformDefaultAiCap(15_000_000)).resolves.toEqual({
      status: 'ok',
      defaultCapMicroUsd: 15_000_000,
    });
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/platform/ai-default-cap',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ capMicroUsd: 15_000_000 }),
      }),
    );
    apiFetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({}) });
    await expect(setPlatformDefaultAiCap(-1)).resolves.toEqual({ status: 'invalid' });
  });
});

describe('OrcamentoPageContent', () => {
  it('mostra total, teto padrão e linhas na ordem da API com formatos e tons', () => {
    const { tree } = contentTree();
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Gasto da plataforma no mês');
    expect(markup).toContain('US$ 21,73');
    expect(markup).toContain('Teto padrão para empresas novas');
    expect(markup).toContain('Vale só para empresas criadas depois.');
    expect(markup).toContain('Empresa');
    expect(markup).toContain('Gasto no mês');
    expect(markup).toContain('>Teto</span>');
    expect(markup).toContain('Uso do teto');
    expect(markup).toContain('Robinson');
    expect(markup).toContain('US$ 8,50');
    expect(markup).toContain('US$ 10,00');
    expect(markup).toContain('85%');
    expect(markup).toContain('data-tone="warning"');
    expect(markup).toContain('20%');
    expect(markup).toContain('data-tone="normal"');
    expect(markup).toContain('Sem Teto');
    expect(markup).toContain('US$ 1,23');
    expect(markup).toContain('Sem teto');
    expect(markup).toContain('data-tone="none"');
    expect(markup).toContain('Estourada');
    expect(markup).toContain('No teto');
    expect(markup).toContain('data-tone="danger"');
    // A ordem é a da API: a linha renderizada segue a lista recebida.
    expect(markup.indexOf('Robinson')).toBeLessThan(markup.indexOf('>Outro<'));
    expect(markup.indexOf('>Outro<')).toBeLessThan(markup.indexOf('Sem Teto'));
    expect(markup.indexOf('Sem Teto')).toBeLessThan(markup.indexOf('Estourada'));
    expect(markup).toContain('Alterar teto padrão para empresas novas');
    expect(markup).toContain('aria-label="Alterar teto de Robinson"');
  });

  it('mostra o carregando enquanto lê, o erro com retry e o vazio sem empresas', () => {
    const loading = renderToStaticMarkup(contentTree({ budgets: null, loading: true }).tree);
    expect(loading).toContain('Carregando orçamento de IA…');
    expect(loading).toContain('role="status"');

    const onRetry = vi.fn();
    const error = contentTree({ budgets: null, onRetry });
    const errorMarkup = renderToStaticMarkup(error.tree);
    expect(errorMarkup).toContain('role="alert"');
    expect(errorMarkup).toContain('Não foi possível carregar o orçamento de IA');
    findButton(collectButtons(error.tree), 'Tentar de novo').onClick(fakeClickEvent());
    expect(onRetry).toHaveBeenCalledTimes(1);

    const empty = renderToStaticMarkup(contentTree({ budgets: { ...budgets, tenants: [] } }).tree);
    expect(empty).toContain('Nenhuma empresa cadastrada.');
    expect(empty).toContain('US$ 21,73');
  });

  it('começar a editar uma linha e cancelar passam pelo controlador', () => {
    const viewing = contentTree();
    findButton(collectButtons(viewing.tree), 'Alterar teto de Robinson', true).onClick(
      fakeClickEvent(),
    );
    expect(viewing.props.onEditCapStart).toHaveBeenCalledWith(robinson);

    const editing = contentTree({ editingTenantId: robinson.tenantId, capDraft: '12,34' });
    const markup = renderToStaticMarkup(editing.tree);
    expect(markup).toContain('aria-label="Teto de Robinson em US$"');
    expect(markup).toContain('value="12,34"');
    const input = collectByType(editing.tree, 'input').find(
      (element) => element.props.name === `cap-${robinson.tenantId}`,
    );
    expect(input).toBeDefined();
    (input?.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: '15' },
    });
    expect(editing.props.onCapDraftChange).toHaveBeenCalledWith('15');
    findButton(collectButtons(editing.tree), 'Cancelar').onClick(fakeClickEvent());
    expect(editing.props.onCapCancel).toHaveBeenCalledTimes(1);
  });

  it('salvar converte US$ para micro-US$, manda a revisão e entrega a linha salva', async () => {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ tenantId: robinson.tenantId, capMicroUsd: 12_340_000, capRevision: 3 }),
    });
    const { props, tree } = contentTree({
      editingTenantId: robinson.tenantId,
      capDraft: '12,34',
    });
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(apiFetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${robinson.tenantId}/ai-cap`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ capMicroUsd: 12_340_000, revision: 2 }),
      }),
    );
    expect(props.onCapSaved).toHaveBeenCalledWith({
      tenantId: robinson.tenantId,
      capMicroUsd: 12_340_000,
      capRevision: 3,
    });
    expect(props.onCapError).not.toHaveBeenCalled();
  });

  it('salvar vazio manda capMicroUsd null (sem teto)', async () => {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ tenantId: robinson.tenantId, capMicroUsd: null, capRevision: 3 }),
    });
    const { props, tree } = contentTree({
      editingTenantId: robinson.tenantId,
      capDraft: '   ',
    });
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(apiFetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({ capMicroUsd: null, revision: 2 }),
      }),
    );
    expect(props.onCapSaved).toHaveBeenCalledWith({
      tenantId: robinson.tenantId,
      capMicroUsd: null,
      capRevision: 3,
    });
  });

  it('valor inválido não chama a rota e mostra o erro no campo', async () => {
    apiFetchMock.mockReset();
    const { props, tree } = contentTree({
      editingTenantId: robinson.tenantId,
      capDraft: 'abc',
    });
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(props.onCapError).toHaveBeenCalledWith(
      'Informe um valor válido em US$, ou deixe vazio para sem teto.',
    );
  });

  it('409 recarrega a lista, entrega a versão nova e mantém a edição para salvar de novo', async () => {
    apiFetchMock.mockReset();
    const fresh: PlatformAiBudgets = {
      ...budgets,
      tenants: budgets.tenants.map((tenant) =>
        tenant.tenantId === robinson.tenantId
          ? { ...tenant, capMicroUsd: 20_000_000, capRevision: 5 }
          : tenant,
      ),
    };
    apiFetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/ai-budgets'))
        return { ok: true, status: 200, json: async () => fresh };
      return { ok: false, status: 409, json: async () => ({}) };
    });
    const { props, tree } = contentTree({
      editingTenantId: robinson.tenantId,
      capDraft: '12,34',
    });
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(props.onCapConflict).toHaveBeenCalledWith(fresh);
    expect(props.onCapSaved).not.toHaveBeenCalled();
  });

  it('400 mostra o erro de salvar no campo, sem entregar linha salva', async () => {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({}) });
    const { props, tree } = contentTree({
      editingTenantId: robinson.tenantId,
      capDraft: '12,34',
    });
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(props.onCapError).toHaveBeenCalledWith(
      'Não foi possível salvar o teto. Confira o valor digitado.',
    );
    expect(props.onCapSaved).not.toHaveBeenCalled();
  });

  it('editar o teto padrão posta o valor e entrega o novo padrão', async () => {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ defaultCapMicroUsd: 15_000_000 }),
    });

    const viewing = contentTree();
    findButton(
      collectButtons(viewing.tree),
      'Alterar teto padrão para empresas novas',
      true,
    ).onClick(fakeClickEvent());
    expect(viewing.props.onDefaultCapEditStart).toHaveBeenCalledTimes(1);

    const editing = contentTree({ defaultCapEditing: true, defaultCapDraft: '15,00' });
    const markup = renderToStaticMarkup(editing.tree);
    expect(markup).toContain('aria-label="Teto padrão para empresas novas em US$"');
    expect(markup).toContain('value="15,00"');
    expect(markup).toContain('Vale só para empresas criadas depois.');

    findButton(collectButtons(editing.tree), 'Salvar').onClick(fakeClickEvent());
    await flush();
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/platform/ai-default-cap',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ capMicroUsd: 15_000_000 }),
      }),
    );
    expect(editing.props.onDefaultCapSaved).toHaveBeenCalledWith(15_000_000);
  });

  it('teto padrão vazio não chama a rota e mostra o erro', async () => {
    apiFetchMock.mockReset();
    const editing = contentTree({ defaultCapEditing: true, defaultCapDraft: '' });
    findButton(collectButtons(editing.tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(editing.props.onDefaultCapError).toHaveBeenCalledWith('Informe um valor válido em US$.');
  });
});

describe('OrcamentoPage', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  const creditAlert: PlatformAlert = {
    id: '55555555-5555-4555-8555-555555555555',
    kind: 'ai_budget_warn80',
    period: '2026-12',
    message: 'O crédito da Vercel AI Gateway está em US$ 1,39, abaixo de US$ 3,00.',
    actionUrl: null,
    createdAt: '2026-12-23T12:00:00.000Z',
    reason: null,
    tenantName: null,
    phoneLast4: null,
    kapsoAccountLabel: null,
  };

  it('busca só os avisos do crédito da IA e trata a falha como null', async () => {
    const reserve = { ...creditAlert, id: 'reserva', kind: 'reserve_low' };
    apiFetchMock.mockResolvedValueOnce(Response.json({ alerts: [reserve, creditAlert] }));
    expect(await loadPlatformAiCreditAlerts()).toEqual([creditAlert]);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/platform/alerts');
    apiFetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    expect(await loadPlatformAiCreditAlerts()).toBeNull();
  });

  it('mostra o aviso de crédito só quando existe um aberto ou quando a leitura falha', () => {
    const render = (creditAlerts?: PlatformAlert[] | null) =>
      renderToStaticMarkup(createElement(OrcamentoPageContent, { budgets, creditAlerts }));
    expect(render([creditAlert])).toContain('Crédito da IA acabando');
    expect(render([creditAlert])).toContain('US$ 1,39');
    expect(render([])).not.toContain('kapso-alerts-title');
    expect(render(null)).toContain('Não foi possível carregar os alertas');
  });

  it('expõe o título e o subtítulo da decisão para o esqueleto', () => {
    expect(ORCAMENTO_PAGE_META).toEqual({
      title: 'Orçamento de IA',
      subtitle:
        'Quanto cada empresa pode gastar com a IA neste mês. No teto, a IA da empresa pausa até o mês virar ou o teto subir.',
    });
  });

  it('renderiza os orçamentos recebidos sem buscar nada', () => {
    const html = renderToStaticMarkup(createElement(OrcamentoPage, { budgets }));
    expect(html).toContain('US$ 21,73');
    expect(html).toContain('85%');
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('sem orçamentos prontos, começa no carregando', () => {
    const html = renderToStaticMarkup(createElement(OrcamentoPage, {}));
    expect(html).toContain('Carregando orçamento de IA…');
  });
});
