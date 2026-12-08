import type { ReactNode } from 'react';

/** Resposta de `POST /api/conversations/:id/return-to-ai`. */
export type ReturnToAiResponse = { controlState: string; replyQueued?: boolean };

/**
 * Fora da janela de 24 horas do WhatsApp a Meta só aceita mensagem com
 * template aprovado, e reativação outbound está fora do MVP. Devolver nesse
 * caso encerra o alerta e a IA espera o cliente escrever de novo; o painel diz
 * isso em vez de prometer uma resposta.
 */
export const WHATSAPP_WINDOW_CLOSED_NOTICE =
  'A última mensagem do cliente tem mais de 24 horas. O WhatsApp só permite responder quando o cliente escrever de novo.';

/** Texto da devolução que não pediu resposta à IA; sem isso, nada a mostrar. */
export function returnToAiNotice(response: ReturnToAiResponse | null): string {
  return response?.replyQueued === false ? WHATSAPP_WINDOW_CLOSED_NOTICE : '';
}

/** Texto único depois de "Devolver para a IA": só a explicação, sem caixa de envio. */
export function ReturnToAiNotice({
  text,
  className,
}: {
  text: string;
  className: string;
}): ReactNode {
  if (!text) return null;
  return (
    <p className={className} role="status">
      {text}
    </p>
  );
}
