import { describe, expect, it } from 'vitest';
import { customerRequestText } from '../src/customer-request.js';

const inbound = (body: string | null) => ({ direction: 'INBOUND' as const, body });
const outbound = (body: string) => ({ direction: 'OUTBOUND' as const, body });

describe('customerRequestText', () => {
  it.each([
    [
      'pet shop',
      'Quanto custa um saco de ração premium de 15 kg?',
      'Vou ver para você. Qual é o seu nome?',
      'Bryan',
    ],
    [
      'clínica',
      'Vocês fazem clareamento a laser?',
      'Vou confirmar. Com quem eu falo?',
      'Ana Souza',
    ],
    ['oficina', 'Preciso trocar a embreagem', 'Claro! Qual é o modelo do carro?', 'Gol 2015'],
  ])('completes a short answer with the request that came before it (%s)', (_, ask, ai, answer) => {
    expect(customerRequestText([inbound('Oi'), inbound(ask), outbound(ai), inbound(answer)])).toBe(
      `Oi\n${ask}\n${answer}`,
    );
  });

  it('never uses what the assistant wrote as the customer request', () => {
    expect(customerRequestText([outbound('Tô por aqui, pode falar.')])).toBe('');
    expect(customerRequestText([outbound('Qual é o seu nome?'), inbound('Bryan')])).toBe('Bryan');
  });

  it('keeps a full request alone', () => {
    expect(
      customerRequestText([
        inbound('Oi'),
        outbound('Oi! No que posso te ajudar?'),
        inbound('Vocês entregam no bairro Centro no sábado?'),
      ]),
    ).toBe('Vocês entregam no bairro Centro no sábado?');
  });

  it('keeps a short message that does not answer a question', () => {
    expect(
      customerRequestText([inbound('Bom dia'), outbound('Temos sim.'), inbound('Quero dois')]),
    ).toBe('Quero dois');
  });
});
