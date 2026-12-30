import type { ContextPack } from './contracts.js';

/** Pergunta que fecha a venda de um item com valor informado. */
export const CLOSE_SALE_QUESTION = 'Posso fechar pra você?';

/**
 * Próximo passo depois do preço. Serviço com agenda leva ao agendamento, e o "sim" do
 * cliente já recebe os horários livres; o resto leva ao fechamento (Brian, 29/12/2026).
 */
export function priceNextStep(itemName: string, context: ContextPack): string {
  const { agenda } = context;
  return agenda && !agenda.openReservation && agenda.services.some(({ name }) => name === itemName)
    ? 'Posso agendar pra você?'
    : CLOSE_SALE_QUESTION;
}
