export type OwnerNoticeEmailMessage = {
  to: string;
  subject: string;
  text: string;
  /** E-mail do administrador da plataforma; a resposta do proprietário vai para ele. */
  replyTo: string;
  /** Chave de idempotência do Resend (`owner-notice:<requestId>`), quando houver. */
  idempotencyKey?: string;
};

export type OwnerNoticeEmailSender = {
  send(message: OwnerNoticeEmailMessage): Promise<void>;
};

/**
 * Aviso ao proprietário pelo mesmo transporte Resend dos convites, em texto
 * puro. O `reply_to` é o e-mail do administrador que enviou — nunca o remetente
 * do sistema — para a resposta do proprietário cair direto nele.
 */
export function createResendOwnerNoticeEmail(input: {
  apiKey: string;
  from: string;
}): OwnerNoticeEmailSender {
  return {
    async send(message) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          'content-type': 'application/json',
          ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: input.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          reply_to: [message.replyTo],
        }),
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    },
  };
}
