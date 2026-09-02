import type { InvitationEmailAdapter, InvitationEmailMessage } from '../invitations.js';

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;',
    };
    return entities[character]!;
  });
}

function invitationHtml(message: InvitationEmailMessage) {
  const tenantName = escapeHtml(message.tenantName);
  const url = escapeHtml(message.url);
  const role = message.role === 'OWNER' ? 'proprietário' : 'integrante';
  const expiresAt = message.expiresAt.toLocaleDateString('pt-BR');

  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;background:#0a0a0a;font-family:Arial,sans-serif;color:#f2f1ed">
    <div style="max-width:560px;margin:0 auto;padding:40px 24px">
      <div style="font-size:28px;font-weight:700;letter-spacing:-0.03em;margin-bottom:32px">Pulso</div>
      <div style="background:#141414;border:1px solid #252525;border-radius:16px;padding:32px">
        <div style="color:#8cf2b4;font-size:13px;font-weight:700;margin-bottom:12px">CONVITE DE ACESSO</div>
        <h1 style="font-size:26px;line-height:1.2;margin:0 0 16px;color:#f2f1ed">Você foi convidado para a Pulso</h1>
        <p style="font-size:16px;line-height:1.6;color:#c7c6c0;margin:0 0 24px">Você recebeu acesso como ${role} de <strong style="color:#f2f1ed">${tenantName}</strong>.</p>
        <a href="${url}" style="display:inline-block;background:#8cf2b4;color:#0a0a0a;text-decoration:none;font-weight:700;padding:14px 20px;border-radius:8px">Acessar painel</a>
        <p style="font-size:13px;line-height:1.6;color:#8b8b85;margin:24px 0 0">Este convite expira em ${expiresAt}. Se você não esperava este convite, pode ignorar este e-mail.</p>
      </div>
      <p style="font-size:12px;line-height:1.6;color:#6b6b66;margin:20px 0 0">Se o botão não abrir, copie este link no navegador:<br><span style="word-break:break-all">${url}</span></p>
    </div>
  </body>
</html>`;
}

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
          html: invitationHtml(message),
        }),
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    },
  };
}
