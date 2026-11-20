import { describe, expect, it } from 'vitest';
import {
  whatsappNumberLabel,
  whatsappState,
  type WhatsAppSummary,
} from '../src/company-profile-tabs.js';
import { playbookSourceLabel } from '../src/settings.js';

const withIntegration: WhatsAppSummary = { connected: true, integrationCount: 1 };
const withoutIntegration: WhatsAppSummary = { connected: false, integrationCount: 0 };

describe('estado da conexão do WhatsApp', () => {
  it('sem integração não conecta nenhum número', () => {
    const connection = { status: 'not_connected' as const, number: null };
    expect(whatsappState(withoutIntegration, connection)).toBe('not_configured');
    expect(whatsappNumberLabel('not_configured', null)).toBe('Nenhum número conectado');
  });

  it('com integração e sem número da Meta fica aguardando verificação', () => {
    const connection = { status: 'connected' as const, number: null };
    expect(whatsappState(withIntegration, connection)).toBe('waiting_verification');
    expect(whatsappNumberLabel('waiting_verification', null)).toBe('Ainda não informado pela Meta');
  });

  it('com número informado fica conectado e nunca esconde o número', () => {
    const connection = { status: 'connected' as const, number: '+55 13 99999-0352' };
    expect(whatsappState(withIntegration, connection)).toBe('connected');
    expect(whatsappNumberLabel('connected', '+55 13 99999-0352')).toBe('+55 13 99999-0352');
  });

  it('integração caída aparece como desconectada mesmo com número', () => {
    const connection = { status: 'disconnected' as const, number: '+55 13 99999-0352' };
    expect(whatsappState(withIntegration, connection)).toBe('disconnected');
  });
});

describe('rótulos das fontes do Playbook', () => {
  it('troca os códigos conhecidos por português', () => {
    expect(playbookSourceLabel('catalogo-aprovado')).toBe('Catálogo aprovado');
    expect(playbookSourceLabel('validacao-proprietario')).toBe('Validado pelo dono');
    expect(playbookSourceLabel('catalog:approved')).toBe('Catálogo aprovado');
    expect(playbookSourceLabel('owner:validation')).toBe('Validado pelo dono');
  });

  it('lê o nome do arquivo publicado', () => {
    expect(playbookSourceLabel('docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md')).toBe(
      'Playbook da empresa',
    );
    expect(
      playbookSourceLabel('docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md'),
    ).toBe('Catálogo de referência');
  });

  it('código desconhecido vira rótulo legível, sem hífen', () => {
    expect(playbookSourceLabel('politica-troca')).toBe('Politica troca');
    expect(playbookSourceLabel('resumo_semanal')).toBe('Resumo semanal');
    expect(playbookSourceLabel('')).toBe('Fonte do Playbook');
  });
});
