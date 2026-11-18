import {
  existingAccountEmail,
  passwordResetCodeEmail,
  verificationCodeEmail,
  type EmailContent,
} from './templates.js';

export type AccessEmailMessage =
  | { kind: 'verification-code'; to: string; code: string }
  | { kind: 'password-reset-code'; to: string; code: string }
  | { kind: 'existing-account'; to: string; panelUrl: string };

export type AccessEmailSender = {
  send(message: AccessEmailMessage): Promise<void>;
};

export function accessEmailContent(message: AccessEmailMessage): EmailContent {
  switch (message.kind) {
    case 'verification-code':
      return verificationCodeEmail({ code: message.code });
    case 'password-reset-code':
      return passwordResetCodeEmail({ code: message.code });
    case 'existing-account':
      return existingAccountEmail({ panelUrl: message.panelUrl });
  }
}

/** Mesmo transporte Resend dos convites; o código nunca entra em log. */
export function createResendAccessEmailSender(input: {
  apiKey: string;
  from: string;
  fetch?: typeof fetch;
}): AccessEmailSender {
  const send = input.fetch ?? fetch;
  return {
    async send(message) {
      const content = accessEmailContent(message);
      const response = await send('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: input.from,
          to: [message.to],
          subject: content.subject,
          text: content.text,
          html: content.html,
        }),
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    },
  };
}
