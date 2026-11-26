export type ConnectionReasonText = {
  title: string;
  step: string;
};

/**
 * Motivo da queda em português claro, sem jargão e sem citar a Kapso, que o
 * cliente nunca vê. Cobre os motivos de `account_update` da Meta, os códigos da
 * sonda e o lembrete de inatividade do app.
 */
const REASONS: Record<string, ConnectionReasonText> = {
  PRIMARY_INACTIVITY: {
    title: 'O WhatsApp Business ficou 14 dias sem ser aberto no celular.',
    step: 'Abra o app e toque em Reconectar.',
  },
  COMPANION_INACTIVITY: {
    title: 'O WhatsApp Business ficou cerca de 30 dias sem ser aberto no celular.',
    step: 'Abra o app e toque em Reconectar.',
  },
  ACCOUNT_DISCONNECTED: {
    title: 'A conta foi desconectada pelo app.',
    step: 'Toque em Reconectar e entre de novo com o WhatsApp Business.',
  },
  USER_RE_REGISTERED: {
    title: 'O número foi registrado em outro aparelho.',
    step: 'Toque em Reconectar e confirme o número no celular certo.',
  },
  CHANGE_NUMBER: {
    title: 'O número foi trocado no app do WhatsApp Business.',
    step: 'Toque em Reconectar para usar o número certo.',
  },
  BUSINESS_DOWNGRADE: {
    title: 'A conta voltou para o WhatsApp comum, sem os recursos do WhatsApp Business.',
    step: 'Instale o WhatsApp Business e toque em Reconectar.',
  },
  ACCOUNT_OFFBOARDED: {
    title: 'A conta saiu da Pulso e o WhatsApp parou de atender.',
    step: 'Toque em Reconectar para voltar a atender.',
  },
  PARTNER_REMOVED: {
    title: 'O acesso da Pulso ao WhatsApp foi removido.',
    step: 'Toque em Reconectar para liberar o acesso de novo.',
  },
  PARTNER_APP_UNINSTALLED: {
    title: 'O aplicativo que conecta o WhatsApp foi removido do celular.',
    step: 'Toque em Reconectar para instalar e conectar de novo.',
  },
  ACCOUNT_DELETED: {
    title: 'A conta do WhatsApp foi apagada.',
    step: 'Toque em Reconectar com um número válido.',
  },
  DISABLED_UPDATE: {
    title: 'A Meta desativou a conta do WhatsApp.',
    step: 'Resolva o aviso da Meta e toque em Reconectar.',
  },
  ACCOUNT_RESTRICTION: {
    title: 'A Meta restringiu a conta.',
    step: 'Resolva a restrição na Meta e toque em Reconectar.',
  },
  ACCOUNT_VIOLATION: {
    title: 'A Meta encontrou uma violação das regras do WhatsApp.',
    step: 'Resolva a violação na Meta e toque em Reconectar.',
  },
  phone_disconnected: {
    title: 'O WhatsApp Business não está mais conectado.',
    step: 'Abra o app e toque em Reconectar.',
  },
  messaging_blocked: {
    title: 'A Meta bloqueou o envio de mensagens.',
    step: 'Resolva o bloqueio na Meta e toque em Reconectar.',
  },
  token_invalid: {
    title: 'A conexão com o WhatsApp expirou.',
    step: 'Toque em Reconectar para renovar a conexão.',
  },
  unhealthy: {
    title: 'O WhatsApp parou de responder à checagem da Pulso.',
    step: 'Toque em Reconectar para restaurar a conexão.',
  },
  messaging_limited: {
    title: 'A Meta limitou o envio de mensagens.',
    step: 'Confira a forma de pagamento na Meta e toque em Reconectar.',
  },
  business_initiated_limited: {
    title: 'Conectado. A Meta pede um cartão só para mensagens que a empresa inicia.',
    step: 'A Pulso só responde seus clientes, então não há cobrança. Você não precisa fazer nada.',
  },
  degraded: {
    title: 'O WhatsApp está com instabilidade na conexão.',
    step: 'Se não voltar sozinho, toque em Reconectar.',
  },
  probe_error: {
    title: 'Não foi possível verificar o WhatsApp agora.',
    step: 'A Pulso tenta de novo em alguns minutos. Se continuar, toque em Reconectar.',
  },
  app_inactivity_reminder: {
    title: 'O WhatsApp Business está há 10 dias sem ser aberto no celular.',
    step: 'Abra o WhatsApp Business no celular para manter a conexão ativa.',
  },
};

const GENERIC: ConnectionReasonText = {
  title: 'O WhatsApp parou de responder.',
  step: 'Toque em Reconectar.',
};

export function describeConnectionReason(code: string | null): ConnectionReasonText {
  if (!code) return GENERIC;
  // Códigos da Meta chegam em maiúsculas; os da sonda, em minúsculas.
  return REASONS[code] ?? REASONS[code.toUpperCase()] ?? GENERIC;
}
