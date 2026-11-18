export type EmailContent = {
  subject: string;
  text: string;
  html: string;
};

const CODE_TTL_MINUTES = 15;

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

function layout(input: {
  label: string;
  title: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  note?: string;
}) {
  const paragraphs = input.paragraphs
    .map(
      (paragraph) =>
        `<p style="font-size:16px;line-height:1.6;color:#c7c6c0;margin:0 0 20px">${paragraph}</p>`,
    )
    .join('\n        ');
  const cta = input.cta
    ? `<a href="${escapeHtml(input.cta.url)}" style="display:inline-block;background:#8cf2b4;color:#0a0a0a;text-decoration:none;font-weight:700;padding:14px 20px;border-radius:8px">${escapeHtml(input.cta.label)}</a>`
    : '';
  const note = input.note
    ? `<p style="font-size:13px;line-height:1.6;color:#8b8b85;margin:24px 0 0">${input.note}</p>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;background:#0a0a0a;font-family:Arial,sans-serif;color:#f2f1ed">
    <div style="max-width:560px;margin:0 auto;padding:40px 24px">
      <div style="font-size:28px;font-weight:700;letter-spacing:-0.03em;margin-bottom:32px">Pulso</div>
      <div style="background:#141414;border:1px solid #252525;border-radius:16px;padding:32px">
        <div style="color:#8cf2b4;font-size:13px;font-weight:700;margin-bottom:12px">${input.label}</div>
        <h1 style="font-size:26px;line-height:1.2;margin:0 0 16px;color:#f2f1ed">${input.title}</h1>
        ${paragraphs}
        ${cta}
        ${note}
      </div>
    </div>
  </body>
</html>`;
}

function codeEmail(input: {
  code: string;
  label: string;
  title: string;
  lead: string;
  textLead: string;
}) {
  const code = input.code;
  return {
    subject: input.title,
    text: `${input.textLead}: ${code}\n\nEle vale por ${CODE_TTL_MINUTES} minutos. Se você não pediu, ignore este e-mail.`,
    html: layout({
      label: input.label,
      title: input.title,
      paragraphs: [
        input.lead,
        `<strong style="display:inline-block;font-size:32px;letter-spacing:0.18em;color:#f2f1ed;background:#0a0a0a;border:1px solid #333;border-radius:10px;padding:14px 20px">${code}</strong>`,
      ],
      note: `Este código vale por ${CODE_TTL_MINUTES} minutos. Se você não pediu, ignore este e-mail.`,
    }),
  } satisfies EmailContent;
}

export function verificationCodeEmail(input: { code: string }): EmailContent {
  return codeEmail({
    code: input.code,
    label: 'CÓDIGO DE ACESSO',
    title: 'Seu código de acesso à Pulso',
    lead: 'Use o código abaixo para confirmar seu e-mail e entrar na Pulso.',
    textLead: 'Seu código de acesso à Pulso',
  });
}

export function passwordResetCodeEmail(input: { code: string }): EmailContent {
  return codeEmail({
    code: input.code,
    label: 'REDEFINIR SENHA',
    title: 'Código para redefinir sua senha da Pulso',
    lead: 'Use o código abaixo para criar uma nova senha da Pulso.',
    textLead: 'Seu código para redefinir a senha da Pulso',
  });
}

export function existingAccountEmail(input: { panelUrl: string }): EmailContent {
  const panelUrl = escapeHtml(input.panelUrl);
  return {
    subject: 'Você já tem conta na Pulso',
    text: `Alguém tentou criar uma conta na Pulso com este e-mail. Você já tem conta: entre em ${input.panelUrl} ou redefina a senha.\n\nSe não foi você, ignore este e-mail.`,
    html: layout({
      label: 'CONTA EXISTENTE',
      title: 'Você já tem conta na Pulso',
      paragraphs: [
        'Alguém tentou criar uma conta na Pulso com este e-mail.',
        'Você já tem conta: entre no painel ou redefina a senha.',
      ],
      cta: { label: 'Entrar na Pulso', url: panelUrl },
      note: 'Se não foi você, ignore este e-mail.',
    }),
  };
}

export function teamInviteEmail(input: {
  tenantName: string;
  role: 'OWNER' | 'MEMBER';
  expiresAt: Date;
  url: string;
}): EmailContent {
  const tenantName = escapeHtml(input.tenantName);
  const url = escapeHtml(input.url);
  const role = input.role === 'OWNER' ? 'proprietário' : 'integrante';
  const expiresAt = input.expiresAt.toLocaleDateString('pt-BR');

  return {
    subject: `Convite para acessar ${input.tenantName} na Pulso`,
    text: `Você foi convidado como ${role} para acessar ${input.tenantName} na Pulso. Crie sua conta, confirme o e-mail com o código que enviaremos e entre pelo link: ${input.url}. O convite expira em ${expiresAt}. Se você não esperava este convite, ignore este e-mail.`,
    html: layout({
      label: 'CONVITE DE ACESSO',
      title: 'Você foi convidado para a Pulso',
      paragraphs: [
        `Você recebeu acesso como ${role} de <strong style="color:#f2f1ed">${tenantName}</strong>.`,
        'Crie sua conta, confirme o e-mail com o código que enviaremos e entre.',
      ],
      cta: { label: 'Acessar painel', url },
      note: `Este convite expira em ${expiresAt}. Se você não esperava este convite, pode ignorar este e-mail.`,
    }),
  };
}
