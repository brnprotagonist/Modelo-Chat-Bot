export type AccessEmailTemplate =
  | { kind: 'verification-code'; code: string }
  | { kind: 'password-reset-code'; code: string }
  | { kind: 'existing-account'; panelUrl: string; resetPasswordUrl: string };

export type AccessEmailContent = { subject: string; text: string; html: string };

export type TeamInvitationTextInput = {
  tenantName: string;
  role: 'OWNER' | 'MEMBER';
  expiresAt: Date;
  url: string;
};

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

function renderEmail(input: {
  logoUrl: string;
  eyebrow: string;
  heading: string;
  body: string;
  footnote: string;
}) {
  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;background:#0a0a0a;font-family:Arial,sans-serif;color:#f2f1ed">
    <div style="max-width:560px;margin:0 auto;padding:40px 24px">
      <div style="margin-bottom:32px">
        <img src="${escapeHtml(input.logoUrl)}" alt="Pulso" width="88" height="15" style="display:block;border:0;outline:none;text-decoration:none">
      </div>
      <div style="background:#141414;border:1px solid #252525;border-radius:16px;padding:32px">
        <div style="color:#8cf2b4;font-size:13px;font-weight:700;letter-spacing:0.08em;margin-bottom:12px">${input.eyebrow}</div>
        <h1 style="font-size:26px;line-height:1.2;margin:0 0 16px;color:#f2f1ed">${input.heading}</h1>
        ${input.body}
      </div>
      <p style="font-size:12px;line-height:1.6;color:#6b6b66;margin:20px 0 0">${input.footnote}</p>
    </div>
  </body>
</html>`;
}

function codeHtml(input: {
  logoUrl: string;
  eyebrow: string;
  heading: string;
  code: string;
}): string {
  const code = escapeHtml(input.code);
  return renderEmail({
    logoUrl: input.logoUrl,
    eyebrow: input.eyebrow,
    heading: input.heading,
    body: `<p style="font-size:16px;line-height:1.6;color:#c7c6c0;margin:0 0 20px">Digite este código na tela da Pulso:</p>
        <div style="font-family:'Courier New',monospace;font-size:34px;line-height:1;letter-spacing:8px;font-weight:700;color:#8cf2b4;background:#0a0a0a;border:1px solid #252525;border-radius:12px;padding:22px 24px;text-align:center;margin:0 0 24px">${code}</div>
        <p style="font-size:16px;line-height:1.6;color:#c7c6c0;margin:0">Ele vale por 15 minutos. Se você não pediu, ignore este e-mail.</p>`,
    footnote:
      'Você recebeu este e-mail porque um código de acesso à Pulso foi solicitado com este endereço.',
  });
}

export function buildAccessEmail(
  template: AccessEmailTemplate,
  options: { logoUrl: string },
): AccessEmailContent {
  if (template.kind === 'verification-code') {
    return {
      subject: 'Seu código de acesso à Pulso',
      text: `Seu código de acesso à Pulso: ${template.code}. Ele vale por 15 minutos. Se você não pediu, ignore este e-mail.`,
      html: codeHtml({
        logoUrl: options.logoUrl,
        eyebrow: 'CÓDIGO DE ACESSO',
        heading: 'Seu código de acesso',
        code: template.code,
      }),
    };
  }

  if (template.kind === 'password-reset-code') {
    return {
      subject: 'Seu código para redefinir a senha na Pulso',
      text: `Seu código para redefinir sua senha na Pulso: ${template.code}. Ele vale por 15 minutos. Se você não pediu, ignore este e-mail.`,
      html: codeHtml({
        logoUrl: options.logoUrl,
        eyebrow: 'REDEFINIR SENHA',
        heading: 'Redefina sua senha',
        code: template.code,
      }),
    };
  }

  const panelUrl = escapeHtml(template.panelUrl);
  const resetPasswordUrl = escapeHtml(template.resetPasswordUrl);
  return {
    subject: 'Você já tem conta na Pulso',
    text: `Alguém tentou criar uma conta na Pulso com este e-mail. Você já tem conta: entre em ${template.panelUrl} ou redefina a senha em ${template.resetPasswordUrl}. Se não foi você, ignore este e-mail.`,
    html: renderEmail({
      logoUrl: options.logoUrl,
      eyebrow: 'VOCÊ JÁ TEM CONTA',
      heading: 'Alguém tentou criar uma conta',
      body: `<p style="font-size:16px;line-height:1.6;color:#c7c6c0;margin:0 0 16px">Alguém tentou criar uma conta na Pulso com este e-mail. Você já tem conta.</p>
        <p style="font-size:16px;line-height:1.6;color:#c7c6c0;margin:0"><a href="${panelUrl}" style="color:#8cf2b4;font-weight:700">Entre no painel</a> ou <a href="${resetPasswordUrl}" style="color:#8cf2b4;font-weight:700">redefina a senha</a>.</p>`,
      footnote: 'Se não foi você, ignore este e-mail.',
    }),
  };
}

export function teamInvitationText(input: TeamInvitationTextInput): string {
  const role = input.role === 'OWNER' ? 'proprietário' : 'integrante';
  return `Você recebeu um convite para acessar ${input.tenantName} na Pulso como ${role}. O convite expira em ${input.expiresAt.toLocaleDateString('pt-BR')}. Acesse o painel: ${input.url}. Se você não esperava este convite, ignore este e-mail.`;
}
