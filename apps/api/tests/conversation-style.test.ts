import { describe, expect, it } from 'vitest';
import { conversationStyleWarnings } from '../src/evals.js';

describe('Pulso Human Conversation v1', () => {
  it('accepts short WhatsApp bubbles with simple punctuation', () => {
    expect(
      conversationStyleWarnings(
        [
          'Aí complica mesmo. A Pulso pode cuidar desse primeiro contato enquanto você tá ocupado',
          'Isso acontece mais durante o dia ou à noite?',
        ],
        'Às vezes eu tô na rua e não consigo responder na mesma hora e o cliente vai para outro estabelecimento',
      ),
    ).toEqual([]);
  });

  it('flags robotic formatting and unnecessary repetition', () => {
    const warnings = conversationStyleWarnings(
      [
        'Entendi — quando você está na rua ou não consegue responder na mesma hora, o cliente acaba optando por outro estabelecimento; a Pulso pode conduzir o próximo passo e fazer o handoff para a equipe. Isso acontece em horários específicos?',
      ],
      'Às vezes eu tô na rua ou não consigo responder na mesma hora e o cliente acaba optando por outro estabelecimento',
    );

    expect(warnings).toEqual(
      expect.arrayContaining([
        'canned_acknowledgement',
        'formal_punctuation',
        'internal_jargon',
        'long_single_bubble',
        'high_customer_repetition',
      ]),
    );
  });
});
