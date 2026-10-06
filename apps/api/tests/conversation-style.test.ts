import { readFile } from 'node:fs/promises';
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

  it('flags long bubbles even when the total reply can fit in three WhatsApp bubbles', () => {
    const warnings = conversationStyleWarnings(
      [
        'A Pulso pode assumir o primeiro atendimento enquanto você está ocupado, entender o que cada pessoa precisa e manter o contexto pra você entrar quando fizer sentido.',
        'Como você já atende pelo WhatsApp, esse é um caso bem direto. Se quiser avançar, a equipe pode montar a proposta a partir dessa necessidade.',
      ],
      'eu já atendo pelo WhatsApp e às vezes não consigo responder',
    );

    expect(warnings).toContain('long_bubble');
    expect(warnings).not.toContain('long_total_reply');
  });

  it('accepts three short useful bubbles without the old 240-character total cap', () => {
    const warnings = conversationStyleWarnings([
      'Pelas fotos já dá pra fazer uma prévia e entender melhor como está a peça antes de qualquer decisão',
      'Se ajudar, uma etapa presencial também pode servir pra conferir medidas, estrutura e acabamento com mais segurança',
      'Aí você escolhe o caminho que fizer mais sentido sem precisar decidir tudo logo de cara',
    ]);

    expect(warnings).toEqual([]);
  });

  it('checks canned acknowledgement prefixes in every bubble', () => {
    expect(
      conversationStyleWarnings([
        'Dá pra cuidar desse primeiro contato enquanto você tá ocupado',
        'Entendi, isso acontece mais durante o dia?',
      ]),
    ).toContain('canned_acknowledgement');
  });

  it('flags corporate phrases even when they do not expose internal field names', () => {
    expect(
      conversationStyleWarnings([
        'A Pulso consegue conduzir o próximo passo e organizar o contexto comercial',
      ]),
    ).toContain('corporate_language');
  });

  it('flags an institutional virtual-assistant introduction after a bare greeting', () => {
    expect(
      conversationStyleWarnings(
        [
          'Oi! Sou o assistente virtual da Robinson & Robinson Tapeçaria. Me conta como posso te ajudar.',
        ],
        'oi',
      ),
    ).toContain('institutional_greeting');
  });

  it('flags a service dump after a simple greeting', () => {
    expect(
      conversationStyleWarnings(
        [
          'Oi! Sou o assistente virtual da Robinson & Robinson Tapeçaria.',
          'A gente faz reforma, fabricação e adaptação de estofados. Me conta o que você precisa que eu te ajudo.',
        ],
        'oi',
      ),
    ).toContain('service_dump_on_greeting');
  });

  it('flags asking for photos and measurements immediately when the customer only expressed interest', () => {
    expect(
      conversationStyleWarnings(
        [
          'Boa! Reforma de sofá a gente faz, com revisão de espuma e madeiramento. Me manda fotos de vários ângulos e as medidas aproximadas?',
        ],
        'tenho interesse em fazer uma reforma de um sofá velho',
      ),
    ).toContain('premature_checklist');
  });

  it('flags dash punctuation that makes WhatsApp copy feel written', () => {
    expect(
      conversationStyleWarnings([
        'Dá pra recuperar bem — o primeiro passo é entender o que mais te incomoda',
      ]),
    ).toContain('dash_punctuation');
  });

  it('flags a colon used to turn an early question into an option menu', () => {
    expect(
      conversationStyleWarnings(['O que tá incomodando mais: o tecido, o assento ou a estrutura?']),
    ).toContain('question_colon');
  });

  it('flags multiple full stops packed into one bubble', () => {
    expect(
      conversationStyleWarnings([
        'Poxa, entendo a chateação. O serviço tem garantia. Me manda uma foto do assento?',
      ]),
    ).toContain('period_heavy_bubble');
  });

  it('accepts the same thought split into short WhatsApp bubbles', () => {
    expect(
      conversationStyleWarnings([
        'Poxa, entendo a chateação',
        'Me manda uma foto do assento que eu já vejo isso pra você?',
      ]),
    ).toEqual([]);
  });

  it('keeps a warm greeting with one light emoji free of warnings', () => {
    expect(
      conversationStyleWarnings(
        ['Oi! Tudo bem? 😊 Me conta, o que você tá querendo fazer por aí?'],
        'oi',
      ),
    ).toEqual([]);
  });

  it('keeps the approved Human Conversation golden set free of robotic-style warnings', async () => {
    const url = new URL('../../../docs/evals/PULSO-HUMAN-CONVERSATION-V1.json', import.meta.url);
    const scenarios = JSON.parse(await readFile(url, 'utf8')) as Array<{
      id: string;
      customer: string;
      good_parts: string[];
      bad_parts?: string[];
      bad_warnings?: string[];
    }>;

    expect(scenarios.length).toBeGreaterThanOrEqual(10);
    for (const scenario of scenarios) {
      expect(
        conversationStyleWarnings(scenario.good_parts, scenario.customer),
        scenario.id,
      ).toEqual([]);
      if (scenario.bad_parts && scenario.bad_warnings) {
        expect(
          conversationStyleWarnings(scenario.bad_parts, scenario.customer),
          scenario.id,
        ).toEqual(expect.arrayContaining(scenario.bad_warnings));
      }
    }
  });
});
