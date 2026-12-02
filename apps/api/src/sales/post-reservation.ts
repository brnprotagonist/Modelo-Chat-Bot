import { AI_CONTACT_STAGES } from './contracts.js';

/**
 * Estado comercial depois de uma ação de agenda. O resumo do dono e a próxima
 * ação são derivados da reserva atual, nunca do texto que a IA escreveu para o
 * turno anterior (A6). Nenhuma etapa daqui pode ser `Comprou`.
 *
 * Os campos usam os mesmos nomes de `SalesTurnDecision` para poderem ser
 * espalhados na decisão do turno e gravados pelo caminho normal do worker.
 */

export type ReservationOwnerState = {
  owner_summary: string;
  next_best_action: string;
  contact_stage: (typeof AI_CONTACT_STAGES)[number];
};

const MAX_OWNER_SUMMARY_CHARS = 280;

function aiContactStage(stage: string): (typeof AI_CONTACT_STAGES)[number] | null {
  return AI_CONTACT_STAGES.find((candidate) => candidate === stage) ?? null;
}

/**
 * Depois de cancelar ou expirar a reserva provisória não há pagamento em jogo:
 * uma etapa de pagamento volta para Em atendimento e as demais ficam, porque o
 * orçamento ou a recusa continuam valendo. `Novo` vira Em atendimento porque o
 * contato já conversou.
 */
export function stageAfterReservationReleased(
  stage: string | undefined,
): (typeof AI_CONTACT_STAGES)[number] {
  const kept = aiContactStage(stage ?? '');
  if (
    kept &&
    kept !== 'Novo' &&
    kept !== 'Sem interesse' &&
    kept !== 'Aguardando pagamento' &&
    kept !== 'Comprovante enviado'
  ) {
    return kept;
  }
  if (kept === 'Sem interesse') return 'Sem interesse';
  return 'Em atendimento';
}

/** O resumo nunca repete o horário que deixou de existir. */
export function releasedReservationOwnerState(input: {
  expired?: boolean;
  contactStage: string | undefined;
}): ReservationOwnerState {
  return {
    owner_summary: (input.expired
      ? 'O prazo do Pix venceu e a reserva foi cancelada. Nenhum pagamento está pendente.'
      : 'Reserva cancelada. Nenhum pagamento está pendente.'
    ).slice(0, MAX_OWNER_SUMMARY_CHARS),
    next_best_action: 'Aguardar resposta do cliente.',
    contact_stage: stageAfterReservationReleased(input.contactStage),
  };
}

/** Reserva provisória aberta: o cliente escolheu um horário e espera o Pix. */
export function heldReservationOwnerState(input: {
  serviceName: string;
  label: string;
}): ReservationOwnerState {
  return {
    owner_summary: `Reserva de ${input.serviceName} para ${input.label}, aguardando o Pix.`.slice(
      0,
      MAX_OWNER_SUMMARY_CHARS,
    ),
    next_best_action: 'Aguardar o comprovante do Pix da reserva.',
    contact_stage: 'Aguardando pagamento',
  };
}

/** Texto fixo do comprovante de uma reserva: o prazo para e o horário fica seguro (#462). */
export const RESERVATION_RECEIPT_REPLY =
  'Recebi seu comprovante! Seu horário está garantido. Assim que o Pix cair, te mando a confirmação final.';

/**
 * Comprovante recebido de uma reserva provisória: o horário continua preso até
 * a decisão do dono e nenhuma Etapa de pagamento vira `Comprou`.
 */
export function receiptReservationOwnerState(input: {
  serviceName: string;
  label: string;
}): ReservationOwnerState {
  return {
    owner_summary:
      `Comprovante recebido para ${input.serviceName} em ${input.label}. A reserva fica segura até você conferir o Pix.`.slice(
        0,
        MAX_OWNER_SUMMARY_CHARS,
      ),
    next_best_action: 'Conferir o comprovante antes de confirmar o pagamento.',
    contact_stage: 'Comprovante enviado',
  };
}
