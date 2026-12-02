/**
 * Configuração do Web Push do painel (issue #464).
 *
 * As chaves VAPID são par do servidor: a pública vai para o navegador, a
 * privada nunca sai daqui. Sem as três variáveis o canal fica desligado e o
 * resto da API sobe normal.
 */
export type WebPushConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

export type WebPushConfigResult =
  { status: 'enabled'; config: WebPushConfig } | { status: 'disabled'; missing: string[] };

const REQUIRED_VARIABLES = [
  'WEB_PUSH_VAPID_PUBLIC_KEY',
  'WEB_PUSH_VAPID_PRIVATE_KEY',
  'WEB_PUSH_SUBJECT',
] as const;

export function parseWebPushConfig(input: NodeJS.ProcessEnv = process.env): WebPushConfigResult {
  const values = {
    publicKey: input.WEB_PUSH_VAPID_PUBLIC_KEY?.trim() ?? '',
    privateKey: input.WEB_PUSH_VAPID_PRIVATE_KEY?.trim() ?? '',
    subject: input.WEB_PUSH_SUBJECT?.trim() ?? '',
  };
  const missing = REQUIRED_VARIABLES.filter((name) => {
    const value = input[name]?.trim();
    return !value;
  });
  if (missing.length > 0) return { status: 'disabled', missing };
  return {
    status: 'enabled',
    config: {
      publicKey: values.publicKey,
      privateKey: values.privateKey,
      subject: values.subject,
    },
  };
}
