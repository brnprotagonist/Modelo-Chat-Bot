import type { ReactNode } from 'react';

/**
 * Contrato compartilhado da Administração da Pulso (desenho novo).
 *
 * Espelha, campo a campo, o que as rotas `/api/platform/*` devolvem hoje:
 * GET tenants (`packages/database/src/platform.ts`), contas Kapso
 * (`kapso/routes.ts`), falhas de conexão (`onboarding/routes.ts`), alertas
 * (`alerts/routes.ts`) e orçamento de IA por empresa (`app.ts`). Datas
 * chegam como string ISO, porque os objetos `Date` do banco passam pelo JSON.
 * As páginas legadas (`platform.tsx` e irmãos) ainda declaram os próprios
 * tipos; as tarefas seguintes das quatro páginas passam a importar daqui.
 */

/** Página atual da administração; a navegação é por estado, sem hash novo. */
export type PlatformPageKey = 'empresas' | 'kapso' | 'falhas' | 'orcamento';

/**
 * Estado fino do canal WhatsApp da empresa, como `whatsappState` sai em
 * GET /api/platform/tenants: `never` quando não há integração viva.
 */
export type PlatformWhatsAppState = 'connected' | 'attention' | 'disconnected' | 'never';

/** Estado real da cobrança derivado no servidor para a lista e o detalhe. */
export type PlatformBillingState =
  'exempt' | 'trial' | 'active' | 'pending' | 'paused' | 'canceled' | 'normal';

/** Resumo exibível da cobrança de uma empresa (`billing` em GET /api/platform/tenants). */
export type PlatformBillingSummary = {
  state: PlatformBillingState;
  /** Dias restantes; só `trial` e `pending` têm contagem. */
  daysLeft: number | null;
  /** Fim da tolerância vigente em `pending`; null nos demais estados. */
  graceEndsAt: string | null;
};

/** Empresa em GET /api/platform/tenants (e nas respostas de suspender, reativar e isenção). */
export type PlatformTenant = {
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
  /** Segmento livre da empresa, só informativo; `null` quando não informado. */
  segment: string | null;
  /** WhatsApp do proprietário em `+<dígitos>`; a Pulso nunca envia mensagem para ele. */
  ownerWhatsapp: string | null;
  /** Isenção de cobrança da plataforma: a empresa está isenta de cobrança. */
  billingExempt: boolean;
  billingExemptChangedAt: string | null;
  billing: PlatformBillingSummary;
  whatsappConnected: boolean;
  whatsappState: PlatformWhatsAppState;
  owner: { email: string; displayName: string | null } | null;
  pendingOwnerInvite: {
    id: string;
    email: string;
    expiresAt: string;
    deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  } | null;
  activePlaybookVersion: string | null;
  /** Só na leitura de uma empresa (`getPlatformTenant`); a lista omite o campo. */
  ownedByActor?: boolean;
  /** Gasto e teto de IA da empresa neste mês (horário de Brasília); `capMicroUsd: null` é sem teto. */
  ai: PlatformTenantAi;
};

/** Gasto e teto de IA de uma empresa no mês, em micro-US$ (US$ 1 = 1 000 000). */
export type PlatformTenantAi = {
  spentMicroUsd: number;
  capMicroUsd: number | null;
  capRevision: number;
};

/** Entrega do convite do proprietário na criação da empresa. */
export type PlatformInvitationDelivery = { mode: 'email' } | { mode: 'manual'; url: string };

/** Resposta de POST /api/platform/tenants. */
export type PlatformTenantCreated = {
  tenant: {
    id: string;
    slug: string;
    name: string;
    operationalStatus: 'ACTIVE' | 'SUSPENDED';
  };
  ownerInvite: {
    id: string;
    tenantId: string;
    email: string;
    inviteeName: string;
    role: 'OWNER';
    permissions: string[];
    status: 'PENDING';
    deliveryStatus: 'PENDING';
    expiresAt: string;
  };
  delivery: PlatformInvitationDelivery;
};

/** Conta da reserva Kapso em GET /api/platform/kapso-accounts. */
export type PlatformKapsoAccountStatus = 'available' | 'in_use' | 'disabled';

export type PlatformKapsoAccount = {
  id: string;
  label: string;
  status: PlatformKapsoAccountStatus;
  apiKeyLast4: string;
  tenantId: string | null;
  tenantName: string | null;
  phoneNumberId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Aviso enviado ao proprietário, em GET /api/platform/tenants/:tenantId/owner-notices. */
export type PlatformOwnerNotice = {
  createdAt: string;
  excerpt: string;
  to: string;
};

/** Resposta da listagem dos últimos avisos ao proprietário (mais novo primeiro, máx. 5). */
export type PlatformOwnerNoticesResponse = {
  notices: PlatformOwnerNotice[];
};

/** Resposta do envio do aviso ao proprietário em POST /api/platform/tenants/:tenantId/owner-notice. */
export type PlatformOwnerNoticeSent = {
  sentAt: string;
  to: string;
};

/**
 * Falha de conexão do WhatsApp registrada pela empresa e lida só pelo
 * PLATFORM_ADMIN, em GET /api/platform/whatsapp-connection-failures.
 */
export type PlatformConnectionFailureReason =
  'portfolio_limit' | 'number_registered' | 'restricted_account';

export type PlatformConnectionFailure = {
  id: string;
  tenantId: string;
  companyName: string;
  createdAt: string;
  reason: PlatformConnectionFailureReason | null;
  params: Record<string, string>;
};

export type PlatformConnectionFailuresResponse = {
  failures: PlatformConnectionFailure[];
};

/** Motivo da queda do canal, com título e passo em português claro. */
export type PlatformWhatsAppConnectionReason = { code: string; title: string; step: string };

/** Alerta operacional aberto, em GET /api/platform/alerts. */
export type PlatformAlertKind =
  | 'connection_down'
  | 'connection_attention'
  | 'number_message_limit'
  | 'account_message_limit'
  | 'account_message_limit_reached'
  | 'reserve_low'
  | 'reserve_empty'
  | 'ai_paused'
  | 'ai_budget_warn80'
  | 'ai_budget_limit';

export type PlatformAlert = {
  id: string;
  kind: PlatformAlertKind;
  period: string;
  message: string;
  actionUrl: string | null;
  createdAt: string;
  reason: PlatformWhatsAppConnectionReason | null;
  tenantName: string | null;
  /** Só os 4 últimos dígitos; o número completo nunca chega ao painel. */
  phoneLast4: string | null;
  kapsoAccountLabel: string | null;
};

export type PlatformAlertsResponse = { alerts: PlatformAlert[] };

/** Linha do gasto de IA de uma empresa no mês, em GET /api/platform/ai-budgets. */
export type PlatformAiBudgetTenant = {
  tenantId: string;
  name: string;
  spentMicroUsd: number;
  /** `null` é sem teto; a empresa sem policy aparece com o teto padrão vigente. */
  capMicroUsd: number | null;
  capRevision: number;
  /** Percentual do teto já gasto; `null` sem teto. */
  percent: number | null;
};

/** Orçamento de IA por empresa, em GET /api/platform/ai-budgets (percentual decrescente, sem teto no fim). */
export type PlatformAiBudgets = {
  month: string;
  totalSpentMicroUsd: number;
  defaultCapMicroUsd: number;
  tenants: PlatformAiBudgetTenant[];
};

/** Resposta de POST /api/platform/tenants/:tenantId/ai-cap. */
export type PlatformAiCapUpdated = {
  tenantId: string;
  capMicroUsd: number | null;
  capRevision: number;
};

/** Resposta de POST /api/platform/ai-default-cap. */
export type PlatformAiDefaultCapUpdated = {
  defaultCapMicroUsd: number;
};

/** Pessoa logada no cabeçalho da administração. */
export type PlatformUser = { name: string | null; email: string };

/** Selo de contagem de um item da navegação lateral. */
export type PlatformNavBadge = {
  /** Texto do selo, como `3` ou `!`. */
  label: string;
  tone?: 'danger' | 'warning';
  title?: string;
};

/** Props do esqueleto da administração (`platform-shell.tsx`). */
export type PlatformShellProps = {
  page: PlatformPageKey;
  onNavigate: (page: PlatformPageKey) => void;
  /** Selos por página; a chave ausente ou `null` esconde o selo. */
  badges?: Partial<Record<PlatformPageKey, PlatformNavBadge | null>>;
  user: PlatformUser;
  onOpenMyAccount: () => void;
  onSignOut: () => void | Promise<void>;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  /** Texto sob "Plataforma no ar" no rodapé da barra lateral, ex.: "3 de 5 empresas ativas". */
  statusText?: string;
  children: ReactNode;
};
