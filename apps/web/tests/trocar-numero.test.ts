import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  disconnectWhatsappNumber,
  WhatsAppDisconnectError,
  type CompanyProfile,
} from '../src/api.js';
import {
  canSwapWhatsappNumber,
  connectActionLabel,
  swapNumberConfirmation,
  swapNumberKapsoError,
  type WhatsAppSummary,
} from '../src/company-profile-tabs.js';

const connected: WhatsAppSummary = { connected: true, integrationCount: 1 };
const withoutIntegration: WhatsAppSummary = { connected: false, integrationCount: 0 };

function profile(
  whatsapp: Partial<CompanyProfile['whatsapp']> = {},
  canEdit = true,
): Pick<CompanyProfile, 'canEdit' | 'whatsapp'> {
  return { canEdit, whatsapp: { status: 'connected', number: '+55 13 99999-0352', ...whatsapp } };
}

function installWindow() {
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    dispatchEvent: vi.fn(),
  });
}

function answerWith(status: number, body: unknown = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

describe('Trocar número no Perfil da empresa', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('o dono vê a troca com número conectado ou em atenção', () => {
    expect(canSwapWhatsappNumber(profile({ state: 'connected' }), connected)).toBe(true);
    expect(canSwapWhatsappNumber(profile({ state: 'attention' }), connected)).toBe(true);
  });

  it('integrante nunca vê a troca, mesmo com número conectado', () => {
    expect(canSwapWhatsappNumber(profile({ state: 'connected' }, false), connected)).toBe(false);
  });

  it('sem número não há o que trocar', () => {
    expect(
      canSwapWhatsappNumber(profile({ state: 'never', number: null }), withoutIntegration),
    ).toBe(false);
    expect(canSwapWhatsappNumber(profile({ state: 'disconnected' }), connected)).toBe(false);
    expect(canSwapWhatsappNumber(profile({ state: 'connected', number: null }), connected)).toBe(
      false,
    );
  });

  it('o botão principal conecta o primeiro número e reconecta um número caído', () => {
    expect(connectActionLabel('never')).toBe('Conectar o WhatsApp');
    expect(connectActionLabel('disconnected')).toBe('Reconectar');
    expect(connectActionLabel('connected')).toBe('Reconectar');
    expect(connectActionLabel('attention')).toBe('Reconectar');
  });

  it('a confirmação explica o efeito e a ação destrutiva', () => {
    expect(swapNumberConfirmation.title).toBe('Trocar o número do WhatsApp?');
    expect(swapNumberConfirmation.text).toContain(
      'A IA para de responder neste número até você conectar o novo.',
    );
    expect(swapNumberConfirmation.text).toContain(
      'As conversas e os contatos continuam no painel.',
    );
    expect(swapNumberConfirmation.confirmLabel).toBe('Desconectar número');
    expect(swapNumberConfirmation.cancelLabel).toBe('Cancelar');
  });
});

describe('desconectar o número', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('chama a rota do dono e devolve o status', async () => {
    installWindow();
    let called = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        called = String(input);
        expect(init?.method).toBe('POST');
        return new Response(JSON.stringify({ status: 'disconnected' }), { status: 200 });
      }),
    );
    await expect(disconnectWhatsappNumber()).resolves.toBe('disconnected');
    expect(called).toBe('/api/onboarding/whatsapp/disconnect');
  });

  it('repetir a troca sem número responde already_disconnected', async () => {
    installWindow();
    answerWith(200, { status: 'already_disconnected' });
    await expect(disconnectWhatsappNumber()).resolves.toBe('already_disconnected');
  });

  it('erro da Kapso vira kapso_error, com mensagem própria na tela', async () => {
    installWindow();
    answerWith(502, { error: 'kapso_error' });
    const failure = await disconnectWhatsappNumber().catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(WhatsAppDisconnectError);
    expect((failure as WhatsAppDisconnectError).code).toBe('kapso_error');
    expect(swapNumberKapsoError).toBe(
      'Não foi possível desconectar agora. Tente de novo em alguns minutos.',
    );
  });

  it('sem autorização de dono vira owner_required', async () => {
    installWindow();
    answerWith(403, { error: 'owner_required' });
    const failure = await disconnectWhatsappNumber().catch((cause: unknown) => cause);
    expect((failure as WhatsAppDisconnectError).code).toBe('owner_required');
  });

  it('qualquer outra falha vira failed', async () => {
    installWindow();
    answerWith(503, { error: 'kapso_not_configured' });
    const failure = await disconnectWhatsappNumber().catch((cause: unknown) => cause);
    expect((failure as WhatsAppDisconnectError).code).toBe('failed');
  });
});
