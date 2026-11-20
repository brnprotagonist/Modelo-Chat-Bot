import { buildAccessEmail } from './templates.js';

/**
 * E-mails transacionais de acesso da Pulso. Chamadores informam só o necessário;
 * assunto, texto, HTML e a marca ficam neste módulo. Códigos e links nunca vão para log.
 */
export type AccessEmailRequest = (
  | { kind: 'verification-code'; to: string; code: string }
  | { kind: 'password-reset-code'; to: string; code: string }
  | { kind: 'existing-account'; to: string; panelUrl: string; resetPasswordUrl: string }
) & {
  /**
   * Id do evento do Neon Auth. O Resend deduplica por ele, então um reinício da
   * API entre as tentativas não repete o e-mail.
   */
  idempotencyKey?: string;
};

export type AccessEmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey?: string;
};

export type AccessEmailSender = {
  send(message: AccessEmailMessage): Promise<void>;
};

export type AccessEmailService = {
  sendAccessEmail(request: AccessEmailRequest): Promise<void>;
};

export function createAccessEmailService(input: {
  sender: AccessEmailSender;
  logoUrl: string;
}): AccessEmailService {
  return {
    async sendAccessEmail(request) {
      const content = buildAccessEmail(request, { logoUrl: input.logoUrl });
      await input.sender.send({
        to: request.to,
        ...(request.idempotencyKey ? { idempotencyKey: request.idempotencyKey } : {}),
        ...content,
      });
    },
  };
}
