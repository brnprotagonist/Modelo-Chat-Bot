import type { ClaimedSalesJob } from '@pulso/database';
import { describe, expect, it } from 'vitest';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { TIME_PREFERENCE_REPLY } from '../src/sales/unconfirmed-time.js';

const job = { conversationId: 'conversa-petshop' } as ClaimedSalesJob;

function pendencyFor(
  reply_parts: string[],
  intent = 'Agendamento de banho e tosa',
  options?: Parameters<typeof handoffPendencyForDecision>[3],
) {
  const decision = {
    reply_parts,
    intent,
    proposed_action: 'REPLY_ONLY',
    knowledge_status: 'SUFFICIENT',
    handoff: { requested: false, reason: null, reason_code: null },
  } as unknown as SalesTurnDecision;
  return handoffPendencyForDecision(decision, job, undefined, options);
}

describe('Pendência do horário que a equipe vai confirmar', () => {
  it.each([
    TIME_PREFERENCE_REPLY,
    'Vou passar seu pedido pra equipe confirmar o horário da sexta, tá? Qualquer coisa eu te aviso por aqui.',
    'Vou encaminhar seu pedido: Thor, porte médio, sexta às 14h. A gente confirma o horário com você, tá bom?',
    'Vou passar seu pedido pro dono confirmar o horário de sexta às 14h e já te aviso por aqui.',
    'Anotado, Ana! O responsável vai te confirmar o agendamento por aqui',
    'Anotei tudo, a equipe confirma com você 🐾',
    'Já encaminhei seu pedido à equipe',
    'Vou ver com o pessoal se dá sexta às 14h',
    'O horário só fica marcado depois que a equipe confirmar',
    'O horário fica confirmado quando a equipe responder',
    'A equipe já te retorna com o horário',
    'Falta só a confirmação da equipe',
    'Vou confirmar sexta às 14h e já te falo',
    'Te confirmo o horário ainda hoje',
  ])('REPLY_ONLY com "%s" avisa o dono', (reply) => {
    expect(pendencyFor([reply])).toEqual({
      kind: 'UNANSWERED_QUESTION',
      dedupeKey: job.conversationId,
      reasonCode: 'Pergunta sem resposta',
      rejectionRule: null,
      rejectedText: null,
      requiredPermission: 'ASSUMIR_CHAT',
    });
  });

  it.each([
    'Me confirma o porte dele e o seu nome, por favor?',
    'Pra pedir a confirmação do horário, me passa nome do tutor e porte do pet?',
    'Quer que eu peça pra equipe confirmar sexta às 14h?',
    'Se quiser agendar, me fala o dia que a equipe confirma o horário',
    'É só me falar o dia e o horário que a equipe confirma',
    'Me passa seu nome que já te confirmo o horário',
    'A equipe confirma o valor da ração pra você',
    'A equipe confirmou, sexta às 14h',
    'A equipe não confirma horário por telefone',
    'A gente responde em horário comercial',
    'Abrimos sábado das 9h às 13h',
    'Banho e tosa porte pequeno sai por R$ 90',
  ])('REPLY_ONLY com "%s" não abre Pendência', (reply) => {
    expect(pendencyFor([reply])).toBeNull();
  });

  it('fora de agendamento, uma promessa da equipe não abre esta Pendência', () => {
    expect(pendencyFor(['A equipe confirma com você'], 'Dúvida sobre ração')).toBeNull();
  });

  it('o orçamento aberto no mesmo turno já avisa o dono', () => {
    expect(
      pendencyFor([TIME_PREFERENCE_REPLY], undefined, { quoteRequestOpened: true }),
    ).toBeNull();
  });
});
