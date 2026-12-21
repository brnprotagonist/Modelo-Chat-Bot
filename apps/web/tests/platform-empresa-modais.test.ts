import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EmpresaModais,
  EmpresaModaisContent,
  fetchPlatformOwnerNotices,
  formatOwnerNoticeDate,
  formatOwnerWhatsapp,
  ownerWhatsappLink,
  type EmpresaModaisContentProps,
  type EmpresaModaisState,
} from '../src/platform-empresa-modais';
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
    whatsappConnected: true,
    whatsappState: 'connected',
    owner: { email: 'dono@empresa.com.br', displayName: 'Dona Exemplo' },
    pendingOwnerInvite: null,
    activePlaybookVersion: 'v2',
    ai: { spentMicroUsd: 1_230_000, capMicroUsd: 10_000_000, capRevision: 3 },
    ...overrides,
  };
}

/** Empresa completa: prontidão de 100% nas quatro checagens. */
const complete = makeTenant();
/** Ativa e isenta, WhatsApp a verificar e sem informações publicadas: 63%. */
const blessingActive = makeTenant({
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'blessing-consultoria',
  name: 'Blessing Consultoria',
  billingExempt: true,
  billingExemptChangedAt: '2026-12-01T12:00:00.000Z',
  billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
  whatsappState: 'attention',
  owner: { email: 'blessing@empresa.com.br', displayName: 'Blessing Consultoria' },
  activePlaybookVersion: null,
});
/** Suspensa, sem proprietário e com convite pendente enviado. */
const blessingSuspended = makeTenant({
  id: '33333333-3333-4333-8333-333333333333',
  slug: 'blessing-consultoria-2',
  name: 'Blessing Consultoria',
  operationalStatus: 'SUSPENDED',
  whatsappConnected: false,
  whatsappState: 'never',
  owner: null,
  pendingOwnerInvite: {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'convite@empresa.com.br',
    expiresAt: '2026-12-20T12:00:00.000Z',
    deliveryStatus: 'SENT',
  },
  activePlaybookVersion: null,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** `apiFetch` lê `window.sessionStorage` (api.ts:20-22): o nó pede o stub. */
function stubFetch(response: { ok: boolean; status?: number; json?: () => Promise<unknown> }) {
  const fetchMock = vi.fn(async () => ({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 500),
    json: response.json ?? (async () => ({})),
  }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', {
    sessionStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
    dispatchEvent: vi.fn(() => true),
  });
  return fetchMock;
}

/** Espera as cadeias de microtarefas dos handlers assíncronos terminarem. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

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

/* ---------- props e árvore do conteúdo ---------- */

function contentProps(
  overrides: Partial<EmpresaModaisContentProps> = {},
): EmpresaModaisContentProps {
  return {
    state: null,
    busy: null,
    toast: null,
    manualInviteUrl: '',
    onClose: vi.fn(),
    onChanged: vi.fn(),
    onEnterSupport: vi.fn(async () => undefined),
    onNavigate: vi.fn(),
    onShowToast: vi.fn(),
    onDismissToast: vi.fn(),
    onSetBusy: vi.fn(),
    onSetManualInviteUrl: vi.fn(),
    ...overrides,
  };
}

function contentTree(
  state: EmpresaModaisState,
  overrides: Partial<EmpresaModaisContentProps> = {},
) {
  const props = contentProps({ state, ...overrides });
  return { props, tree: EmpresaModaisContent(props) };
}

describe('Detalhes da empresa', () => {
  it('mostra anel de prontidão, as cinco checagens, a zona de perigo e o rodapé', () => {
    const { tree } = contentTree({ kind: 'details', tenant: complete });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Detalhes da empresa');
    expect(markup).toContain('Tudo o que o suporte precisa saber antes de entrar.');
    expect(markup).toContain('data-size="lg"');
    expect(markup).toContain('empresa-exemplo');
    expect(markup).toContain('>Ativa</span>');
    expect(markup).toContain('100%');
    expect(markup).toContain('Pronta para a IA atender');
    expect(markup).toContain('Status, proprietário, WhatsApp e informações publicadas.');
    for (const label of [
      'Status',
      'Proprietário',
      'WhatsApp',
      'Informações da empresa',
      'Cobrança',
    ]) {
      expect(markup, label).toContain(label);
    }
    expect(markup).toContain('Conectado');
    expect(markup).toContain('Publicadas · v2');
    expect(markup).toContain('Cobrança normal');
    expect(markup).toContain('Suspender empresa');
    expect(markup).toContain('A empresa perde o acesso até você reativar.');
    expect(markup).toContain('Isentar de cobrança');
    expect(markup).toContain('Acessar painel');
  });

  it('empresa a verificar e isenta: 63%, textos longos e selo de isenção', () => {
    const { tree } = contentTree({ kind: 'details', tenant: blessingActive });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('63%');
    expect(markup).toContain('Quase pronta');
    expect(markup).toContain('Número cadastrado · verificar conexão');
    expect(markup).toContain('Não publicadas');
    expect(markup).toContain('Isenta de cobrança');
    expect(markup).not.toContain('Teste grátis sem prazo');
  });

  it('a checagem Cobrança mostra o estado real vindo do servidor', () => {
    const late = makeTenant({
      id: '55555555-5555-4555-8555-555555555555',
      billing: { state: 'pending', daysLeft: 2, graceEndsAt: '2026-12-20T00:00:00.000Z' },
    });
    const { tree } = contentTree({ kind: 'details', tenant: late });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Pagamento pendente');
    expect(markup).not.toContain('Cobrança normal');
  });

  it('suspender, isentar e acessar painel navegam para os modais certos', () => {
    const { props, tree } = contentTree({ kind: 'details', tenant: complete });
    const buttons = collectButtons(tree);
    findButton(buttons, 'Suspender').onClick(fakeClickEvent());
    findButton(buttons, 'Isentar de cobrança').onClick(fakeClickEvent());
    findButton(buttons, 'Acessar painel').onClick(fakeClickEvent());
    expect(props.onNavigate).toHaveBeenCalledWith({ kind: 'suspend', tenant: complete });
    expect(props.onNavigate).toHaveBeenCalledWith({ kind: 'exemption', tenant: complete });
    expect(props.onNavigate).toHaveBeenCalledWith({ kind: 'enter', tenant: complete });
  });

  it('nome repetido aparece com Comparar quando a lista completa está ligada', () => {
    const { props, tree } = contentTree(
      { kind: 'details', tenant: blessingActive },
      { tenants: [blessingActive, blessingSuspended] },
    );
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Existe outra empresa com o mesmo nome');
    expect(markup).toContain('blessing-consultoria-2 · suspensa');
    findButton(collectButtons(tree), 'Comparar').onClick(fakeClickEvent());
    expect(props.onNavigate).toHaveBeenCalledWith({
      kind: 'compare',
      tenants: [blessingActive, blessingSuspended],
    });

    const lonely = contentTree({ kind: 'details', tenant: blessingActive });
    expect(renderToStaticMarkup(lonely.tree)).not.toContain('Existe outra empresa');
  });
});

describe('segmento e WhatsApp do proprietário no Detalhes', () => {
  const withContacts = makeTenant({
    segment: 'Estética',
    ownerWhatsapp: '+5511990000000',
  });

  it('mostra o segmento e a linha do WhatsApp formatado com o link wa.me só quando há número', () => {
    const { tree } = contentTree({ kind: 'details', tenant: withContacts });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('>Segmento</strong>');
    expect(markup).toContain('>Estética</span>');
    expect(markup).toContain('Editar segmento');
    expect(markup).toContain('>WhatsApp do proprietário</strong>');
    expect(markup).toContain('+55 (11) 99000-0000');
    expect(markup).toContain('href="https://wa.me/5511990000000"');
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('>Abrir conversa</a>');

    const bare = contentTree({ kind: 'details', tenant: complete });
    const bareMarkup = renderToStaticMarkup(bare.tree);
    expect(bareMarkup).toContain('>Segmento</strong>');
    expect(bareMarkup).toContain('>Não informado</span>');
    expect(bareMarkup).not.toContain('WhatsApp do proprietário');
    expect(bareMarkup).not.toContain('Abrir conversa');
    expect(bareMarkup).not.toContain('wa.me/');
  });

  it('formatOwnerWhatsapp e ownerWhatsappLink montam o número como as pessoas escrevem uma vez só', () => {
    expect(formatOwnerWhatsapp('+5511990000000')).toBe('+55 (11) 99000-0000');
    expect(formatOwnerWhatsapp('+551134000000')).toBe('+55 (11) 3400-0000');
    expect(formatOwnerWhatsapp('+14155552671')).toBe('+14155552671');
    expect(ownerWhatsappLink('+5511990000000')).toBe('https://wa.me/5511990000000');
  });

  it('editar abre o campo com o valor atual e digitar avisa o controlador', () => {
    const onSegmentDraftChange = vi.fn();
    const { tree } = contentTree(
      { kind: 'details', tenant: withContacts },
      { segmentDraft: 'Estética', onSegmentDraftChange },
    );
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('name="segment"');
    expect(markup).toContain('value="Estética"');
    expect(markup).toContain('maxLength="60"');

    const input = collectByType(tree, 'input').find((element) => element.props.name === 'segment');
    expect(input).toBeDefined();
    (input?.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: 'Beleza' },
    });
    expect(onSegmentDraftChange).toHaveBeenCalledWith('Beleza');
  });

  it('começar a editar e cancelar passam pelo controlador, sem chamar a rota', () => {
    const onSegmentEditStart = vi.fn();
    const onSegmentCancel = vi.fn();
    const viewing = contentTree({ kind: 'details', tenant: withContacts }, { onSegmentEditStart });
    findButton(collectButtons(viewing.tree), 'Editar segmento').onClick(fakeClickEvent());
    expect(onSegmentEditStart).toHaveBeenCalledWith('Estética');

    const editing = contentTree(
      { kind: 'details', tenant: withContacts },
      { segmentDraft: 'Rascunho', onSegmentCancel },
    );
    findButton(collectButtons(editing.tree), 'Cancelar').onClick(fakeClickEvent());
    expect(onSegmentCancel).toHaveBeenCalledTimes(1);
  });

  it('salvar posta o segmento aparado na rota, recarrega e entrega a empresa salva', async () => {
    const updated: PlatformTenant = { ...withContacts, segment: 'Novo segmento' };
    const fetchMock = stubFetch({ ok: true, json: async () => updated });
    const onSegmentSaved = vi.fn();
    const { props, tree } = contentTree(
      { kind: 'details', tenant: withContacts },
      { segmentDraft: ' Novo segmento ', onSegmentSaved },
    );
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${withContacts.id}/segment`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ segment: 'Novo segmento' }),
      }),
    );
    expect(props.onChanged).toHaveBeenCalledTimes(1);
    expect(onSegmentSaved).toHaveBeenCalledWith(updated);
  });

  it('salvar vazio limpa o segmento com segment null na rota', async () => {
    const updated: PlatformTenant = { ...withContacts, segment: null };
    const fetchMock = stubFetch({ ok: true, json: async () => updated });
    const { tree } = contentTree(
      { kind: 'details', tenant: withContacts },
      { segmentDraft: '   ' },
    );
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${withContacts.id}/segment`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ segment: null }) }),
    );
  });

  it('falha ao salvar mostra o erro no campo e não entrega empresa salva', async () => {
    stubFetch({ ok: false });
    const onSegmentSaved = vi.fn();
    const onSegmentError = vi.fn();
    const { props, tree } = contentTree(
      { kind: 'details', tenant: withContacts },
      { segmentDraft: 'Novo segmento', onSegmentSaved, onSegmentError },
    );
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(onSegmentError).toHaveBeenCalledWith('Não foi possível salvar o segmento.');
    expect(onSegmentSaved).not.toHaveBeenCalled();
    expect(props.onChanged).not.toHaveBeenCalled();
  });
});

describe('teto de IA no Detalhes', () => {
  const withCap = makeTenant({
    ai: { spentMicroUsd: 1_230_000, capMicroUsd: 10_000_000, capRevision: 3 },
  });

  it('mostra gasto de teto, ou o gasto com Sem teto quando não há teto', () => {
    const { tree } = contentTree({ kind: 'details', tenant: withCap });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('>Teto de IA no mês</strong>');
    expect(markup).toContain('US$ 1,23 de US$ 10,00');
    expect(markup).toContain('aria-label="Alterar teto de IA no mês"');

    const noCap = makeTenant({
      ai: { spentMicroUsd: 1_230_000, capMicroUsd: null, capRevision: 1 },
    });
    const bareMarkup = renderToStaticMarkup(contentTree({ kind: 'details', tenant: noCap }).tree);
    expect(bareMarkup).toContain('US$ 1,23 · Sem teto');
  });

  it('editar abre o campo com o valor atual e digitar avisa o controlador', () => {
    const onAiCapDraftChange = vi.fn();
    const onAiCapEditStart = vi.fn();
    const viewing = contentTree({ kind: 'details', tenant: withCap }, { onAiCapEditStart });
    findButton(collectButtons(viewing.tree), 'Alterar teto de IA no mês', true).onClick(
      fakeClickEvent(),
    );
    expect(onAiCapEditStart).toHaveBeenCalledWith('10,00');

    const editing = contentTree(
      { kind: 'details', tenant: withCap },
      { aiCapDraft: '10,00', onAiCapDraftChange },
    );
    const markup = renderToStaticMarkup(editing.tree);
    expect(markup).toContain('name="aiCap"');
    expect(markup).toContain('value="10,00"');
    const input = collectByType(editing.tree, 'input').find(
      (element) => element.props.name === 'aiCap',
    );
    (input?.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: '15' },
    });
    expect(onAiCapDraftChange).toHaveBeenCalledWith('15');
  });

  it('salvar posta o teto convertido com a revisão e entrega a empresa com o teto novo', async () => {
    const fetchMock = stubFetch({
      ok: true,
      json: async () => ({
        tenantId: withCap.id,
        capMicroUsd: 15_000_000,
        capRevision: 4,
      }),
    });
    const onAiCapSaved = vi.fn();
    const { props, tree } = contentTree(
      { kind: 'details', tenant: withCap },
      { aiCapDraft: '15,00', onAiCapSaved },
    );
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${withCap.id}/ai-cap`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ capMicroUsd: 15_000_000, revision: 3 }),
      }),
    );
    expect(props.onChanged).toHaveBeenCalledTimes(1);
    expect(onAiCapSaved).toHaveBeenCalledWith({
      ...withCap,
      ai: { spentMicroUsd: 1_230_000, capMicroUsd: 15_000_000, capRevision: 4 },
    });
  });

  it('salvar vazio manda sem teto (null) com a revisão atual', async () => {
    const fetchMock = stubFetch({
      ok: true,
      json: async () => ({ tenantId: withCap.id, capMicroUsd: null, capRevision: 4 }),
    });
    const { props, tree } = contentTree({ kind: 'details', tenant: withCap }, { aiCapDraft: '  ' });
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${withCap.id}/ai-cap`,
      expect.objectContaining({
        body: JSON.stringify({ capMicroUsd: null, revision: 3 }),
      }),
    );
    expect(props.onChanged).toHaveBeenCalledTimes(1);
  });

  it('409 mostra o aviso de conflito no campo e não entrega empresa salva', async () => {
    const fetchMock = stubFetch({ ok: false, status: 409 });
    // A releitura da lista também falha neste stub: o aviso sozinho fica no campo.
    const onAiCapSaved = vi.fn();
    const onAiCapError = vi.fn();
    const { tree } = contentTree(
      { kind: 'details', tenant: withCap },
      { aiCapDraft: '15,00', onAiCapSaved, onAiCapError },
    );
    findButton(collectButtons(tree), 'Salvar').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalled();
    expect(onAiCapError).toHaveBeenCalledWith(
      'O teto mudou enquanto você editava. Confira e salve de novo.',
    );
    expect(onAiCapSaved).not.toHaveBeenCalled();
  });
});

describe('convite pendente no Detalhes (D5)', () => {
  it('mostra e-mail, validade e envio, sem mostrar o bloco quando não há convite', () => {
    const { tree } = contentTree({ kind: 'details', tenant: blessingSuspended });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Convite do proprietário');
    expect(markup).toContain('convite@empresa.com.br');
    expect(markup).toContain('Válido até 20/12/2026');
    expect(markup).toContain('Enviado');
    expect(markup).toContain('Renovar convite');
    expect(markup).toContain('Revogar convite');
    expect(markup).toContain('Reativar empresa');
    expect(markup).toContain('A empresa volta a usar a Pulso.');

    const clean = contentTree({ kind: 'details', tenant: complete });
    const cleanMarkup = renderToStaticMarkup(clean.tree);
    expect(cleanMarkup).not.toContain('Convite do proprietário');
    expect(cleanMarkup).not.toContain('Renovar convite');
  });

  it('renovar com entrega manual mostra o link para copiar, como no legado', async () => {
    const fetchMock = stubFetch({
      ok: true,
      json: async () => ({
        delivery: { mode: 'manual', url: 'https://pulso.example/convite/manual' },
      }),
    });
    const { props, tree } = contentTree({ kind: 'details', tenant: blessingSuspended });
    findButton(collectButtons(tree), 'Renovar convite').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/platform/invitations/44444444-4444-4444-8444-444444444444/resend',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(props.onSetManualInviteUrl).toHaveBeenCalledWith('https://pulso.example/convite/manual');
    expect(props.onShowToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Novo link gerado. O link anterior não é mais válido.' }),
    );
    expect(props.onChanged).toHaveBeenCalledTimes(1);

    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const withLink = contentTree(
      { kind: 'details', tenant: blessingSuspended },
      { manualInviteUrl: 'https://pulso.example/convite/manual' },
    );
    const markup = renderToStaticMarkup(withLink.tree);
    expect(markup).toContain('Link do convite');
    expect(markup).toContain('https://pulso.example/convite/manual');
    findButton(collectButtons(withLink.tree), 'Copiar link').onClick(fakeClickEvent());
    await flush();
    expect(writeText).toHaveBeenCalledWith('https://pulso.example/convite/manual');
  });

  it('revogar apaga o convite, fecha o modal e o toast não oferece desfazer', async () => {
    const fetchMock = stubFetch({ ok: true });
    const { props, tree } = contentTree({ kind: 'details', tenant: blessingSuspended });
    findButton(collectButtons(tree), 'Revogar convite').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/platform/invitations/44444444-4444-4444-8444-444444444444',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(props.onChanged).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    const toast = (props.onShowToast as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(toast.message).toBe('Convite revogado.');
    expect(toast.actionLabel).toBeUndefined();
    expect(toast.onAction).toBeUndefined();
  });
});

describe('confirmar suspender (D11)', () => {
  it('pede confirmação com o texto do desenho e o confirmar chama a API real', async () => {
    const fetchMock = stubFetch({ ok: true });
    const { props, tree } = contentTree({ kind: 'suspend', tenant: complete });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain(`Suspender ${complete.name}?`);
    expect(markup).toContain(
      'A empresa perde o acesso à Pulso até você reativar. Você pode reativar a qualquer momento.',
    );
    expect(markup).toContain('data-autofocus');

    findButton(collectButtons(tree), 'Suspender empresa').onClick(fakeClickEvent());
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${complete.id}/suspend`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(props.onChanged).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);

    const toast = (props.onShowToast as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(toast.message).toBe(`${complete.name} foi suspensa.`);
    expect(toast.actionLabel).toBe('Desfazer');

    fetchMock.mockClear();
    toast.onAction();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${complete.id}/reactivate`,
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

describe('reativar no Detalhes', () => {
  it('é imediato, chama a API real e o toast não oferece desfazer', async () => {
    const fetchMock = stubFetch({ ok: true });
    const { props, tree } = contentTree({ kind: 'details', tenant: blessingSuspended });
    findButton(collectButtons(tree), 'Reativar').onClick(fakeClickEvent());
    await flush();

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${blessingSuspended.id}/reactivate`,
      expect.objectContaining({ method: 'POST' }),
    );
    const toast = (props.onShowToast as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(toast).toMatchObject({
      message: `${blessingSuspended.name} foi reativada.`,
      tone: 'success',
    });
    expect(toast.actionLabel).toBeUndefined();
    expect(toast.onAction).toBeUndefined();
  });
});

describe('isenção de cobrança (D11)', () => {
  it('isentar confirma com o texto do legado e desfazer remove pela API real', async () => {
    const fetchMock = stubFetch({ ok: true });
    const { props, tree } = contentTree({ kind: 'exemption', tenant: complete });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Isentar de cobrança?');
    expect(markup).toContain(
      `${complete.name} fica isenta de cobrança: a IA continua respondendo mesmo sem assinatura.`,
    );

    findButton(collectButtons(tree), 'Isentar de cobrança').onClick(fakeClickEvent());
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${complete.id}/billing-exemption`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ exempt: true }) }),
    );
    const toast = (props.onShowToast as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(toast.message).toBe(`${complete.name} está isenta de cobrança.`);
    expect(toast.actionLabel).toBe('Desfazer');

    fetchMock.mockClear();
    toast.onAction();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${complete.id}/billing-exemption`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ exempt: false }) }),
    );
  });

  it('remover explica a tolerância de 5 dias antes de a IA pausar', async () => {
    const fetchMock = stubFetch({ ok: true });
    const { props, tree } = contentTree({ kind: 'exemption', tenant: blessingActive });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Remover a isenção?');
    expect(markup).toContain(
      `${blessingActive.name} volta a ter cobrança normal. A empresa ganha 5 dias de tolerância para assinar antes de a IA pausar.`,
    );
    expect(markup).not.toContain('próximo ciclo');

    findButton(collectButtons(tree), 'Remover isenção').onClick(fakeClickEvent());
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${blessingActive.id}/billing-exemption`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ exempt: false }) }),
    );
    const toast = (props.onShowToast as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(toast.message).toBe(`${blessingActive.name} não está mais isenta de cobrança.`);
    // O inverso existe (isentar de novo), então há Desfazer chamando a API real.
    expect(toast.actionLabel).toBe('Desfazer');

    fetchMock.mockClear();
    toast.onAction();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/platform/tenants/${blessingActive.id}/billing-exemption`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ exempt: true }) }),
    );
  });
});

describe('Entrar como suporte', () => {
  it('mostra o aviso do desenho e chama onEnterSupport só com o ID, como o legado', async () => {
    const onEnterSupport = vi.fn(async () => undefined);
    const { tree } = contentTree({ kind: 'enter', tenant: complete }, { onEnterSupport });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Entrar como suporte');
    expect(markup).toContain(complete.name);
    expect(markup).toContain(
      `Você vai abrir o painel da ${complete.name} como suporte. O que fizer lá vale para a empresa.`,
    );
    expect(markup).not.toContain('Você entra para consultar');

    findButton(collectButtons(tree), 'Abrir painel').onClick(fakeClickEvent());
    await flush();
    expect(onEnterSupport).toHaveBeenCalledTimes(1);
    expect(onEnterSupport).toHaveBeenCalledWith(complete.id);
    expect(typeof onEnterSupport.mock.calls[0][0]).toBe('string');
  });

  it('empresa suspensa ganha a checagem de consulta, sem perder o botão', () => {
    const { tree } = contentTree({ kind: 'enter', tenant: blessingSuspended });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Empresa suspensa');
    expect(markup).toContain('Você entra para consultar. A empresa continua sem acesso.');
    expect(markup).toContain('Abrir painel');
  });
});

describe('Comparar empresas com o mesmo nome', () => {
  it('lado a lado com diferenças em negrito e atalho para a suspensa sem dono', () => {
    const { props, tree } = contentTree({
      kind: 'compare',
      tenants: [blessingActive, blessingSuspended],
    });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Empresas com o mesmo nome');
    expect(markup).toContain('Blessing Consultoria');
    expect(markup).toContain('Lado a lado, para você decidir se são a mesma empresa.');
    expect(markup).toContain('blessing-consultoria');
    expect(markup).toContain('blessing-consultoria-2');
    for (const label of ['Status', 'Proprietário', 'WhatsApp', 'Informações', 'Cobrança']) {
      expect(markup, label).toContain(label);
    }
    expect(markup).toContain('Ativa');
    expect(markup).toContain('Suspensa');
    expect(markup).toContain('Sem proprietário');
    expect(markup).toContain('Verificar conexão');
    expect(markup).toContain('Não configurado');
    expect(markup).toContain('Isenta de cobrança');
    expect(markup).toContain('Cobrança normal');
    expect(markup).not.toContain('Teste grátis sem prazo');
    expect(markup).toContain('Em negrito, o que é diferente entre elas.');
    expect(markup).toContain('pa-compare-diff');
    expect(markup).toContain('data-size="xl"');

    findButton(collectButtons(tree), 'Abrir a suspensa').onClick(fakeClickEvent());
    expect(props.onNavigate).toHaveBeenCalledWith({ kind: 'details', tenant: blessingSuspended });

    findButton(collectButtons(tree), 'Fechar').onClick(fakeClickEvent());
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('últimos avisos ao proprietário no Detalhes', () => {
  const notices = [
    {
      createdAt: '2026-12-18T15:30:00.000Z',
      excerpt: 'Olá, Dona Exemplo! Reconecte o WhatsApp da Empresa Exemplo, por favor.',
      to: 'dono@empresa.com.br',
    },
    {
      createdAt: '2026-12-17T12:00:00.000Z',
      excerpt: 'O WhatsApp da Empresa Exemplo ainda não está conectado.',
      to: 'dono@empresa.com.br',
    },
  ];

  it('lista data em Brasília e o começo do texto de cada aviso enviado', () => {
    const { tree } = contentTree({ kind: 'details', tenant: complete }, { ownerNotices: notices });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Últimos avisos ao proprietário');
    // 15:30 UTC vira 12:30 em America/Sao_Paulo.
    expect(markup).toContain('18/12/2026 12:30');
    expect(markup).toContain('17/12/2026 09:00');
    expect(markup).toContain('Reconecte o WhatsApp da Empresa Exemplo, por favor.');
    expect(markup).toContain('ainda não está conectado.');
    expect(markup).not.toContain('Nenhum aviso enviado.');
  });

  it('sem avisos, mostra o estado vazio', () => {
    const { tree } = contentTree({ kind: 'details', tenant: complete }, { ownerNotices: [] });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Últimos avisos ao proprietário');
    expect(markup).toContain('Nenhum aviso enviado.');
  });

  it('falha na busca mostra o erro curto e o resto do detalhe continua', () => {
    const { tree } = contentTree(
      { kind: 'details', tenant: complete },
      { ownerNoticesFailed: true },
    );
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain('Não foi possível carregar os últimos avisos.');
    expect(markup).toContain('Detalhes da empresa');
    expect(markup).toContain('Suspender empresa');
    expect(markup).toContain('Acessar painel');
  });

  it('formatOwnerNoticeDate converte para Brasília e não inventa data', () => {
    expect(formatOwnerNoticeDate('2026-12-18T15:30:00.000Z')).toBe('18/12/2026 12:30');
    expect(formatOwnerNoticeDate('ontem')).toBe('Data não informada');
  });

  it('fetchPlatformOwnerNotices lê a rota dos últimos 5 da empresa', async () => {
    const fetchMock = stubFetch({ ok: true, json: async () => ({ notices }) });
    await expect(fetchPlatformOwnerNotices(complete.id)).resolves.toEqual(notices);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/platform/tenants/${complete.id}/owner-notices`);
  });

  it('fetchPlatformOwnerNotices com erro da rota não devolve lista inventada', async () => {
    stubFetch({ ok: false });
    await expect(fetchPlatformOwnerNotices(complete.id)).rejects.toThrow(
      'Não foi possível carregar os últimos avisos.',
    );
  });
});

describe('controlador EmpresaModais', () => {
  const baseProps = {
    onClose: vi.fn(),
    onChanged: vi.fn(),
    onEnterSupport: vi.fn(async () => undefined),
  };

  it('sem estado não renderiza camada', () => {
    const markup = renderToStaticMarkup(
      createElement(EmpresaModais, { ...baseProps, state: null }),
    );
    expect(markup).not.toContain('pa-modal');
  });

  it('cada estado abre o modal certo com o título do desenho', () => {
    const cases: { state: EmpresaModaisState; title: string }[] = [
      { state: { kind: 'details', tenant: complete }, title: 'Detalhes da empresa' },
      { state: { kind: 'suspend', tenant: complete }, title: `Suspender ${complete.name}?` },
      { state: { kind: 'exemption', tenant: blessingActive }, title: 'Remover a isenção?' },
      { state: { kind: 'enter', tenant: complete }, title: 'Entrar como suporte' },
      {
        state: { kind: 'compare', tenants: [blessingActive, blessingSuspended] },
        title: 'Empresas com o mesmo nome',
      },
    ];
    for (const { state, title } of cases) {
      const markup = renderToStaticMarkup(createElement(EmpresaModais, { ...baseProps, state }));
      expect(markup, title).toContain(title);
      expect(markup, title).toContain('role="dialog"');
      expect(markup, title).toContain('aria-label="Fechar"');
    }
  });
});
