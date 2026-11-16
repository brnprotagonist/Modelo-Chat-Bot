import type { BillingAlert, BillingAlertEmailSender } from './service.js';

/** Mesmo transporte Resend usado pelos convites; o cartão nunca passa por aqui. */
export function createResendBillingAlertEmail(input: {
  apiKey: string;
  from: string;
}): BillingAlertEmailSender {
  return async (message: BillingAlert) => {
    const periodEnd = message.periodEnd
      ? message.periodEnd.toLocaleDateString('pt-BR')
      : 'sem período pago';
    const amount = (message.amountCents / 100).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: input.from,
        to: [message.to],
        subject: `Cancelar assinatura na AmploPay: ${message.tenantName}`,
        text: [
          `A empresa ${message.tenantName} (${message.tenantId}) pediu o cancelamento da assinatura mensal de ${amount}.`,
          `O cancelamento vale até o fim do período pago (${periodEnd}) e a conta Kapso deve voltar para a reserva.`,
          'A AmploPay não documenta cancelamento por API. Cancele no painel da AmploPay.',
        ].join('\n'),
      }),
    });
    if (!response.ok) throw new Error(`resend_http_${response.status}`);
  };
}
