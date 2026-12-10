import { type ReactNode, useEffect, useState } from 'react';
import {
  isWhatsAppConnectionState,
  loadCompanyProfile,
  type CompanyProfile,
  type WhatsAppConnectionState,
  type WhatsAppConnectionView,
} from '../api.js';
import { timeAgo } from '../relative-time.js';
import { Skeleton, SkeletonText } from '../ui/index.js';

/** Esqueleto de uma aba: as linhas seguem o tamanho real do conteúdo. */
export function ProfileTabSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="profile-skeleton" role="status" aria-label="Carregando">
      <Skeleton width="220px" height="22px" radius="8px" />
      <SkeletonText lines={rows} lineHeight="14px" />
      <Skeleton width="160px" height="40px" radius="10px" />
    </div>
  );
}

/** Feedback de uma aba, dentro do fluxo: nada de cartão em volta. */
export function Feedback({ children, tone }: { children: ReactNode; tone: 'error' | 'success' }) {
  return (
    <p className="profile-feedback" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

export function useCompanyProfile() {
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    loadCompanyProfile(controller.signal)
      .then(setProfile)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt]);
  return { profile, setProfile, failed, retry: () => setAttempt((value) => value + 1) };
}

/** O estado vem da mesma resposta de configurações que o rodapé do menu usa. */
export type WhatsAppSummary = { connected: boolean; integrationCount: number };

export type WhatsAppState = WhatsAppConnectionState;

export const whatsappStates: Record<
  WhatsAppConnectionState,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral'; hint: string }
> = {
  connected: {
    label: 'Conectado',
    tone: 'success',
    hint: 'Número verificado pela Meta. A IA atende por ele quando estiver ligada.',
  },
  attention: {
    label: 'Atenção',
    tone: 'warning',
    hint: 'A conexão precisa de atenção. Veja o motivo e o passo para resolver.',
  },
  disconnected: {
    label: 'Desconectado',
    tone: 'danger',
    hint: 'A conexão caiu. Use Reconectar para voltar a atender.',
  },
  never: {
    label: 'Nenhum número conectado',
    tone: 'neutral',
    hint: 'Nenhum número conectado ainda. Use Conectar o WhatsApp para iniciar a conexão com a Meta.',
  },
};

/**
 * Lê o estado real da API. Uma API antiga não manda `state`: nesse caso o
 * estado vem do `status` legado, como manda o contrato.
 */
export function connectionView(
  source: (Partial<WhatsAppConnectionView> & { status?: string }) | null | undefined,
  summary?: WhatsAppSummary | null,
): WhatsAppConnectionView {
  const legacy: WhatsAppConnectionState =
    source?.status === 'disconnected'
      ? 'disconnected'
      : source?.status === 'connected'
        ? 'connected'
        : summary?.integrationCount
          ? 'attention'
          : 'never';
  return {
    state: isWhatsAppConnectionState(source?.state) ? source.state : legacy,
    checkedAt: typeof source?.checkedAt === 'string' ? source.checkedAt : null,
    reason: source?.reason ?? null,
  };
}

export function whatsappState(
  connection: CompanyProfile['whatsapp'],
  summary?: WhatsAppSummary | null,
): WhatsAppState {
  return connectionView(connection, summary).state;
}

export function whatsappNumberLabel(state: WhatsAppState, number: string | null) {
  if (number) return number;
  return state === 'never' ? 'Nenhum número conectado' : 'Ainda não informado pela Meta';
}

/** O primeiro número se conecta; um número que caiu se reconecta. */
export function connectActionLabel(state: WhatsAppState) {
  return state === 'never' ? 'Conectar o WhatsApp' : 'Reconectar';
}

/** Textos da confirmação de troca de número. */
export const swapNumberConfirmation = {
  title: 'Trocar o número do WhatsApp?',
  text: 'A IA para de responder neste número até você conectar o novo. As conversas e os contatos continuam no painel.',
  confirmLabel: 'Desconectar número',
  cancelLabel: 'Cancelar',
};

export const swapNumberKapsoError =
  'Não foi possível desconectar agora. Tente de novo em alguns minutos.';

/**
 * Só o dono troca o número, e só quando há um número conectado. Todo número do
 * produto entra pela conta Kapso da empresa, então "há número" é o mesmo que
 * "conectado pela Kapso".
 */
export function canSwapWhatsappNumber(
  profile: Pick<CompanyProfile, 'canEdit' | 'whatsapp'>,
  summary?: WhatsAppSummary | null,
) {
  const state = whatsappState(profile.whatsapp, summary);
  return (
    profile.canEdit &&
    Boolean(profile.whatsapp.number) &&
    (state === 'connected' || state === 'attention')
  );
}

/** Hora da última checagem em texto curto: "verificado agora", "há 5 min", "há 2h05", "há 3 dias e 0h00". */
export function connectionCheckLabel(checkedAt: string | null, now = Date.now()) {
  if (!checkedAt) return null;
  const time = Date.parse(checkedAt);
  if (Number.isNaN(time)) return null;
  const ago = timeAgo(now - time, { minUnit: 'minute' });
  return ago ? `verificado ${ago}` : 'verificado agora';
}

/** Rótulo e tom do rodapé: a cor nunca é o único sinal, o texto sempre acompanha. */
export function whatsappFooterStatus(view: WhatsAppConnectionView, now = Date.now()) {
  const { label, tone } = whatsappStates[view.state];
  const checked = connectionCheckLabel(view.checkedAt, now);
  return { tone, text: checked ? `${label} · ${checked}` : label };
}

export type TeamPermission =
  | 'ASSUMIR_CHAT'
  | 'APROVAR_PAGAMENTOS'
  | 'VISUALIZAR_ORCAMENTOS'
  | 'APROVAR_REJEITAR_ORCAMENTOS'
  | 'GERENCIAR_EQUIPE';

export type PixKeyType = 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';

export type PaymentMethod = {
  id: string;
  method: 'PIX';
  label: string;
  pixKeyType: PixKeyType;
  pixKey: string;
  recipientName: string;
  isDefault: boolean;
};

export type TeamMember = {
  authSubject: string;
  email: string;
  displayName: string | null;
  role: 'OWNER' | 'MEMBER';
  permissions: TeamPermission[];
};

export type InvitationDelivery = { mode: 'email' } | { mode: 'manual'; url: string };

export type PendingInvitation = {
  id: string;
  email: string;
  inviteeName: string | null;
  role: 'MEMBER';
  permissions: TeamPermission[];
  status: 'PENDING';
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  expiresAt: string;
};

/** Resposta de `/api/settings`: a mesma leitura alimenta todas as abas do perfil. */
export type SettingsView = {
  canManageTeam: boolean;
  canManagePaymentMethods: boolean;
  canEditPaymentNotIdentifiedText: boolean;
  canRequestPlaybookChange: boolean;
  viewerPermissions: TeamPermission[];
  billingEnabled: boolean;
  whatsapp: { connected: boolean; integrationCount: number };
  paymentMethods: PaymentMethod[];
  paymentNotIdentifiedText: string;
  retention: {
    rawMediaDaysAfterOpportunityClose: number;
    messagesDaysAfterOpportunityClose: number;
    commercialMemoryMonthsAfterLastActivity: number;
    technicalLogsDays: number;
    criticalAuditMonths: number;
  };
  team: TeamMember[];
  pendingInvites: PendingInvitation[];
};

/** Erro, aviso e recarga da página do perfil, usados pelas abas que salvam. */
export type ProfileFeedback = {
  setError: (message: string) => void;
  setNotice: (message: string) => void;
  reload: () => Promise<boolean>;
};

const playbookSourceLabels: Record<string, string> = {
  'catalogo-aprovado': 'Catálogo aprovado',
  'catalog:approved': 'Catálogo aprovado',
  'catalog-reference-set': 'Catálogo de referência',
  'validacao-proprietario': 'Validado pelo dono',
  'owner:validation': 'Validado pelo dono',
  playbook: 'Informações da empresa',
};

/** Rótulo humano para a fonte publicada; código cru nunca chega à tela. */
export function playbookSourceLabel(source: string) {
  const key = source.trim();
  const file = key.split(/[\\/]/).pop() ?? key;
  const base = file.replace(/\.[a-z0-9]+$/i, '');
  const known = playbookSourceLabels[key.toLowerCase()] ?? playbookSourceLabels[base.toLowerCase()];
  if (known) return known;
  const words = base
    .replace(/[-_:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!words) return 'Fonte das informações';
  return words.charAt(0).toUpperCase() + words.slice(1);
}
