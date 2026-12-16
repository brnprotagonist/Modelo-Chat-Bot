import { describe, expect, it } from 'vitest';
import { integracoesSubtabs } from '../src/integrations-agenda-model.js';

describe('Sub-abas de Integrações', () => {
  it('aparecem na ordem Google Agenda, Horários e Serviços com horário', () => {
    expect(integracoesSubtabs.map((tab) => tab.id)).toEqual(['google', 'horarios', 'servicos']);
    expect(integracoesSubtabs.map((tab) => tab.label)).toEqual([
      'Google Agenda',
      'Horários',
      'Serviços com horário',
    ]);
  });

  it('cada sub-aba explica em passos curtos o que o dono configura', () => {
    expect(integracoesSubtabs.map((tab) => tab.steps)).toEqual([
      [
        'Conecte a agenda do Google onde você quer receber as reservas.',
        'A IA marca cada reserva nessa agenda.',
        'Você recebe o aviso no celular pelo app do Google Agenda.',
      ],
      [
        'Marque os dias e horários em que você atende.',
        'A IA só oferece horários dentro deles.',
      ],
      [
        'Escolha os serviços que precisam de horário marcado.',
        'Informe quanto tempo cada um dura.',
        'A IA oferece só horários livres na sua agenda.',
      ],
    ]);
  });
});
