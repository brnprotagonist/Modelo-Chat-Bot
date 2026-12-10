import { describe, expect, it } from 'vitest';
import {
  connectionCheckLabel,
  connectionView,
  whatsappFooterStatus,
  whatsappNumberLabel,
  whatsappState,
  type WhatsAppSummary,
} from '../src/company-profile-tabs.js';
import { playbookSourceLabel } from '../src/settings.js';

const withIntegration: WhatsAppSummary = { connected: true, integrationCount: 1 };
const withoutIntegration: WhatsAppSummary = { connected: false, integrationCount: 0 };
const now = Date.parse('2026-11-23T12:10:00.000Z');

describe('estado da conexão do WhatsApp', () => {
  it('sem integração não conecta nenhum número', () => {
    const connection = { status: 'not_connected' as const, number: null };
    expect(whatsappState(connection, withoutIntegration)).toBe('never');
    expect(whatsappNumberLabel('never', null)).toBe('Nenhum número conectado');
  });

  it('API antiga com status conectado aparece como conectado, mesmo sem número', () => {
    const connection = { status: 'connected' as const, number: null };
    expect(whatsappState(connection, withIntegration)).toBe('connected');
    expect(whatsappNumberLabel('connected', null)).toBe('Ainda não informado pela Meta');
  });

  it('com número informado fica conectado e nunca esconde o número', () => {
    const connection = { status: 'connected' as const, number: '+55 13 99999-0352' };
    expect(whatsappState(connection, withIntegration)).toBe('connected');
    expect(whatsappNumberLabel('connected', '+55 13 99999-0352')).toBe('+55 13 99999-0352');
  });

  it('integração caída aparece como desconectada mesmo com número', () => {
    const connection = { status: 'disconnected' as const, number: '+55 13 99999-0352' };
    expect(whatsappState(connection, withIntegration)).toBe('disconnected');
  });

  it('o estado do contrato vence o status legado', () => {
    const connection = {
      status: 'connected' as const,
      number: '+55 13 99999-0352',
      state: 'attention' as const,
      checkedAt: '2026-11-23T12:05:00.000Z',
      reason: { code: 'primary_inactivity', title: 'Abra o app', step: 'Abra e reconecte.' },
    };
    const view = connectionView(connection, withIntegration);
    expect(view.state).toBe('attention');
    expect(view.reason?.title).toBe('Abra o app');
  });
});

describe('rodapé do estado do WhatsApp', () => {
  const view = (
    state: 'connected' | 'attention' | 'disconnected' | 'never',
    checkedAt: string | null,
  ) => ({ state, checkedAt, reason: null }) as const;

  it('mostra o texto com a hora da última checagem nos quatro estados', () => {
    expect(whatsappFooterStatus(view('connected', '2026-11-23T12:05:00.000Z'), now)).toEqual({
      tone: 'success',
      text: 'Conectado · verificado há 5 min',
    });
    expect(whatsappFooterStatus(view('attention', '2026-11-23T12:05:00.000Z'), now)).toEqual({
      tone: 'warning',
      text: 'Atenção · verificado há 5 min',
    });
    expect(whatsappFooterStatus(view('disconnected', '2026-11-23T12:05:00.000Z'), now)).toEqual({
      tone: 'danger',
      text: 'Desconectado · verificado há 5 min',
    });
    expect(whatsappFooterStatus(view('never', null), now)).toEqual({
      tone: 'neutral',
      text: 'Nenhum número conectado',
    });
  });

  it('nunca pinta de vermelho um texto de sucesso', () => {
    const connected = whatsappFooterStatus(view('connected', null), now);
    expect(connected.tone).toBe('success');
    expect(connected.text).toBe('Conectado');
  });

  it('menos de um minuto vira "verificado agora"', () => {
    expect(connectionCheckLabel('2026-11-23T12:09:40.000Z', now)).toBe('verificado agora');
    expect(connectionCheckLabel(null, now)).toBeNull();
    expect(connectionCheckLabel('sem data', now)).toBeNull();
  });
});

describe('rótulos das fontes publicadas', () => {
  it('troca os códigos conhecidos por português', () => {
    expect(playbookSourceLabel('catalogo-aprovado')).toBe('Catálogo aprovado');
    expect(playbookSourceLabel('validacao-proprietario')).toBe('Validado pelo dono');
    expect(playbookSourceLabel('catalog:approved')).toBe('Catálogo aprovado');
    expect(playbookSourceLabel('owner:validation')).toBe('Validado pelo dono');
  });

  it('lê o nome do arquivo publicado', () => {
    expect(playbookSourceLabel('docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md')).toBe(
      'Informações da empresa',
    );
    expect(
      playbookSourceLabel('docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md'),
    ).toBe('Catálogo de referência');
  });

  it('código desconhecido vira rótulo legível, sem hífen', () => {
    expect(playbookSourceLabel('politica-troca')).toBe('Politica troca');
    expect(playbookSourceLabel('resumo_semanal')).toBe('Resumo semanal');
    expect(playbookSourceLabel('')).toBe('Fonte das informações');
  });
});
