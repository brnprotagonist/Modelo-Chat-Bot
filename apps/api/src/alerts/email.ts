import type { OperationalAlertEmailSender } from './service.js';

/** Mesmo transporte Resend dos convites; nenhum segredo vai no corpo. */
export function createResendOperationalAlertEmail(input: {
  apiKey: string;
  from: string;
}): OperationalAlertEmailSender {
  return async (message) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: input.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    });
    if (!response.ok) throw new Error(`resend_http_${response.status}`);
  };
}
