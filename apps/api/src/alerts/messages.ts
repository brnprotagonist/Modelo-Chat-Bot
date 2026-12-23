import type { OperationalAlert } from '@pulso/database';
import { describeConnectionReason } from '../onboarding/connection-reasons.js';
import { resolvePanelPath } from '../panel-url.js';

/** 800 mensagens do bot no mês num número: o dono cadastra cartão na Meta. */
export const BOT_MESSAGE_ALERT_THRESHOLD = 800;
/** 1.600 mensagens no mês numa conta: o Brian é avisado antes do limite. */
export const ACCOUNT_MESSAGE_ALERT_THRESHOLD = 1600;
export const DEFAULT_MONTHLY_MESSAGE_LIMIT = 2000;

export const META_BILLING_URL = 'https://business.facebook.com/billing_hub/payment_settings';
export const AI_PAUSED_MESSAGE = 'Atendimento automático pausado, fale com a Pulso';
export const CONNECTION_DOWN_MESSAGE =
  'A conexão do WhatsApp caiu. Reconecte para a IA voltar a atender.';
export const CONNECTION_ATTENTION_MESSAGE =
  'A conexão do WhatsApp precisa de atenção. Abra o painel para ver o que fazer.';
export const BOT_MESSAGE_LIMIT_MESSAGE =
  'A IA já enviou 800 mensagens neste mês. Cadastre um cartão na Meta para manter o atendimento.';

export const AI_PROVIDER_BLOCKED_MESSAGE =
  'A Vercel AI Gateway recusou a IA por falta de crédito ou de orçamento. A IA não responde aos clientes até a liberação.';

function formatUsd(usd: number): string {
  return `US$ ${usd.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function aiCreditLowMessage(balanceUsd: number, thresholdUsd: number): string {
  return `O crédito da Vercel AI Gateway está em ${formatUsd(balanceUsd)}, abaixo de ${formatUsd(thresholdUsd)}. Adicione crédito antes que a IA pare de responder.`;
}

export function connectionDownActionUrl(panelPublicUrl: string): string {
  return resolvePanelPath(panelPublicUrl, '/conectar').toString();
}

export function reserveMessage(available: number): string {
  return available === 0
    ? 'A reserva de contas está vazia. Novas empresas não conseguem conectar o WhatsApp.'
    : 'A reserva tem apenas 1 conta disponível. Cadastre mais contas antes que acabe.';
}

export type OperationalAlertEmail = {
  to: string;
  subject: string;
  text: string;
};

export function buildAlertEmail(
  alert: OperationalAlert,
  context: {
    platformAlertEmail: string | null;
    ownerEmail: string | null;
    tenantName: string | null;
  },
): OperationalAlertEmail | null {
  const actionUrl = alert.actionUrl ?? '';

  if (alert.kind === 'connection_down') {
    if (!context.tenantName) return null;
    return {
      to: context.ownerEmail!,
      subject: `Reconecte o WhatsApp da ${context.tenantName}`,
      text: [
        `A conexão do WhatsApp da ${context.tenantName} caiu e o atendimento automático está parado.`,
        'Abra o painel e clique em Reconectar:',
        actionUrl,
        'Ao reconectar, a IA volta a atender as mensagens novas.',
      ].join('\n'),
    };
  }

  if (alert.kind === 'connection_attention') {
    if (!context.tenantName) return null;
    const reason = describeConnectionReason(alert.reasonCode);
    return {
      to: context.ownerEmail!,
      subject: `O WhatsApp da ${context.tenantName} precisa de atenção`,
      text: [
        `A conexão do WhatsApp da ${context.tenantName} precisa de atenção.`,
        reason.title,
        reason.step,
        'Abra o painel:',
        actionUrl,
      ].join('\n'),
    };
  }

  if (alert.kind === 'number_message_limit') {
    if (!context.tenantName) return null;
    return {
      to: context.ownerEmail!,
      subject: `A IA da ${context.tenantName} já enviou 800 mensagens neste mês`,
      text: [
        `A IA da ${context.tenantName} já enviou 800 mensagens neste mês.`,
        'Para continuar sem custo por mensagem no WhatsApp, cadastre um cartão na Meta:',
        '1. Abra o Gerenciador de Negócios da Meta.',
        '2. Entre em Configurações de pagamento.',
        '3. Adicione um cartão de crédito e confirme.',
        actionUrl,
      ].join('\n'),
    };
  }

  if (alert.kind === 'ai_paused') {
    if (!context.tenantName) return null;
    return {
      to: context.ownerEmail!,
      subject: `A IA da ${context.tenantName} está pausada`,
      text: [
        `A IA da ${context.tenantName} está pausada: a assinatura ou o teste grátis venceu.`,
        'O WhatsApp continua conectado e as mensagens ficam registradas para você responder.',
        'Regularize a assinatura no painel para a IA voltar a atender sozinha.',
      ].join('\n'),
    };
  }

  // Crédito do provedor de IA: sem empresa, só a plataforma resolve.
  if (!alert.tenantId && (alert.kind === 'ai_budget_warn80' || alert.kind === 'ai_budget_limit')) {
    if (!context.platformAlertEmail) return null;
    const blocked = alert.kind === 'ai_budget_limit';
    return {
      to: context.platformAlertEmail,
      subject: blocked
        ? 'A IA parou: a Vercel recusou por orçamento'
        : 'O crédito da IA está acabando',
      text: [
        alert.message,
        'Na Vercel, abra AI Gateway e confira o crédito da conta e os orçamentos do time e da chave.',
      ].join('\n'),
    };
  }

  // 80% do teto de IA: e-mail só da plataforma, um por empresa por mês. A
  // mensagem gravada no alerta já traz gasto e teto em US$.
  if (alert.kind === 'ai_budget_warn80') {
    const to = context.platformAlertEmail;
    if (!to) return null;
    return {
      to,
      subject: context.tenantName
        ? `Empresa ${context.tenantName} chegou a 80% do teto de IA`
        : 'Uma empresa chegou a 80% do teto de IA',
      text: [alert.message, `Mês: ${alert.period}.`].join('\n'),
    };
  }

  // No teto, o dono é avisado pela faixa do painel e pelo push único.
  if (alert.kind === 'ai_budget_limit') return null;

  if (alert.kind === 'account_message_limit_reached') {
    if (!context.tenantName) return null;
    return {
      to: context.ownerEmail!,
      subject: 'Atendimento automático pausado',
      text: [
        `A empresa ${context.tenantName} atingiu 2.000 mensagens neste mês.`,
        AI_PAUSED_MESSAGE,
        'O atendimento automático volta no próximo mês.',
        actionUrl,
      ].join('\n'),
    };
  }

  const to = context.platformAlertEmail;
  if (!to) return null;

  if (alert.kind === 'account_message_limit') {
    return {
      to,
      subject: 'Conta de WhatsApp com 1.600 mensagens no mês',
      text: [
        alert.message,
        'A conta chegou a 1.600 mensagens recebidas e enviadas neste mês.',
        `Limite do plano: ${DEFAULT_MONTHLY_MESSAGE_LIMIT} mensagens por mês.`,
      ].join('\n'),
    };
  }

  return {
    to,
    subject:
      alert.kind === 'reserve_empty'
        ? 'Reserva de contas vazia'
        : 'Reserva de contas com apenas 1 conta',
    text: alert.message,
  };
}
