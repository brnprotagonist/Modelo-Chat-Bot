import type { AccessEmailSender } from './service.js';

export function createResendAccessEmailSender(input: {
  apiKey: string;
  from: string;
  fetchImpl?: typeof fetch;
}): AccessEmailSender {
  const fetchImpl = input.fetchImpl ?? fetch;
  return {
    async send(message) {
      const response = await fetchImpl('https://api.resend.com/emails', {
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
          html: message.html,
        }),
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    },
  };
}
