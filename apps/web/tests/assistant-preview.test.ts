import { describe, expect, it } from 'vitest';
import { guidedAssistantReply } from '../src/assistant-preview.js';

describe('prévia guiada sem inferência', () => {
  it('mostra diferentes saudações conforme a personalidade', () => {
    expect(guidedAssistantReply('Olá!', 'FRIENDLY_CLOSE', 'Orçamentos')).toContain('orçamento');
    expect(guidedAssistantReply('Oi!', 'PROFESSIONAL_DIRECT', '')).toContain('Olá.');
    expect(guidedAssistantReply('bom dia', 'CASUAL_WELCOMING', '')).toContain('Que bom');
  });

  it('não inventa preço, agendamento ou transferência para humano', () => {
    expect(guidedAssistantReply('Quanto custa?', 'FRIENDLY_CLOSE', '')).toContain(
      'confirmar os valores',
    );
    expect(guidedAssistantReply('Quero agendar', 'FRIENDLY_CLOSE', '')).toContain('sem confirmar');
    expect(guidedAssistantReply('Quero atendente', 'FRIENDLY_CLOSE', '')).toContain(
      'nenhum encaminhamento',
    );
  });

  it('avisa que perguntas livres exigem o modo com IA', () => {
    expect(
      guidedAssistantReply('Qual garantia vocês dão?', 'FRIENDLY_CLOSE', 'Explique garantias'),
    ).toContain('sem IA');
  });
});
