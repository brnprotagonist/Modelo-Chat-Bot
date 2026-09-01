import type { InvitationEmailAdapter } from '../invitations.js';

export function createResendInvitationEmailAdapter(input: {
  apiKey: string;
  from: string;
}): InvitationEmailAdapter {
  return {
    async sendInvitation(message) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: input.from,
          to: [message.to],
          subject: `Convite para acessar ${message.tenantName} na Pulso`,
          text: message.text,
        }),
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    },
  };
}
