import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  billingExemptionView,
  billingStateView,
  fetchPlatformTenants,
  reactivatePlatformTenant,
  resendPlatformInvitation,
  revokePlatformInvitation,
  sameNameTenants,
  setPlatformTenantBillingExemption,
  suspendPlatformTenant,
  tenantAvatarColor,
  whatsappStateView,
} from './platform-empresas.js';
import {
  AI_CAP_CONFLICT_MESSAGE,
  formatUsdMicroUsd,
  parseUsdInput,
  setPlatformTenantAiCap,
  usdInputValue,
} from './platform-orcamento.js';
import { apiFetch } from './api.js';
import { platformInitials } from './platform-shell.js';
import type {
  PlatformOwnerNotice,
  PlatformOwnerNoticesResponse,
  PlatformTenant,
} from './platform-types.js';

/**
 * Modais de empresa da Administração (desenho novo): Detalhes, Comparar,
 * confirmar suspender, isenção de cobrança e Entrar como suporte, ligados
 * às chamadas reais de `platform-empresas.tsx`. O pai guarda o estado do
 * modal (via `onOpenDetails`/`onOpenCompare`/`onRequestSuspend`/
 * `onRequestExemption` da página Empresas) e chama `onChanged` para
 * recarregar a lista; as trocas internas (Detalhes → Comparar etc.) passam
 * pelos mesmos callbacks quando o pai os fornece.
 */
export type EmpresaModaisState =
  | { kind: 'details'; tenant: PlatformTenant }
  | { kind: 'compare'; tenants: PlatformTenant[] }
  | { kind: 'suspend'; tenant: PlatformTenant }
  | { kind: 'exemption'; tenant: PlatformTenant }
  | { kind: 'enter'; tenant: PlatformTenant };

export type EmpresaModalToast = {
  message: string;
  tone?: 'success' | 'danger' | 'info';
  actionLabel?: string;
  onAction?: () => void;
};

export type EmpresaModaisProps = {
  state: EmpresaModaisState | null;
  onClose: () => void;
  onChanged: () => void;
  /** Mesma assinatura do legado: recebe só o ID (`app.tsx` `enterSupport`). */
  onEnterSupport: (tenantId: string) => Promise<void>;
  /** Lista completa, para o aviso de nome repetido no Detalhes (D10: slug). */
  tenants?: readonly PlatformTenant[];
  onOpenDetails?: (tenant: PlatformTenant) => void;
  onOpenCompare?: (tenants: PlatformTenant[]) => void;
  onRequestSuspend?: (tenant: PlatformTenant) => void;
  onRequestExemption?: (tenant: PlatformTenant) => void;
  onRequestEnter?: (tenant: PlatformTenant) => void;
};

export type EmpresaModaisContentProps = {
  state: EmpresaModaisState | null;
  tenants?: readonly PlatformTenant[];
  busy: string | null;
  toast: EmpresaModalToast | null;
  manualInviteUrl: string;
  /** Rascunho do segmento em edição no Detalhes; `null`/ausente = fora da edição. */
  segmentDraft?: string | null;
  segmentError?: string;
  /** Rascunho do teto de IA em edição no Detalhes; `null`/ausente = fora da edição. */
  aiCapDraft?: string | null;
  aiCapError?: string;
  /** Últimos avisos ao proprietário no Detalhes; `undefined` = ainda carregando. */
  ownerNotices?: PlatformOwnerNotice[];
  /** A busca dos últimos avisos falhou; o resto do Detalhes segue funcionando. */
  ownerNoticesFailed?: boolean;
  onClose: () => void;
  onChanged: () => void;
  onEnterSupport: (tenantId: string) => Promise<void>;
  onNavigate: (state: EmpresaModaisState) => void;
  onShowToast: (toast: EmpresaModalToast) => void;
  onDismissToast: () => void;
  onSetBusy: (busy: string | null) => void;
  onSetManualInviteUrl: (url: string) => void;
  onSegmentEditStart?: (initial: string) => void;
  onSegmentDraftChange?: (value: string) => void;
  onSegmentCancel?: () => void;
  onSegmentSaved?: (tenant: PlatformTenant) => void;
  onSegmentError?: (message: string) => void;
  onAiCapEditStart?: (initial: string) => void;
  onAiCapDraftChange?: (value: string) => void;
  onAiCapCancel?: () => void;
  onAiCapSaved?: (tenant: PlatformTenant) => void;
  /** 409: a empresa recém-lida chegou; o controlador troca a linha e mantém a edição. */
  onAiCapConflict?: (tenant: PlatformTenant) => void;
  onAiCapError?: (message: string) => void;
};

/* ---------- ícones do desenho (traço 1.8, como no protótipo) ---------- */

type ModalIconName =
  'building' | 'shield' | 'copy' | 'alert' | 'check' | 'x' | 'money' | 'arrowR' | 'clock';

const modalIcons: Record<ModalIconName, ReactNode> = {
  building: (
    <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4" />
  ),
  shield: <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3ZM9 12l2 2 4-4" />,
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0 2 2v3" />
    </>
  ),
  alert: <path d="M12 3 2 21h20Z M12 10v5M12 18h.01" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  money: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  arrowR: <path d="M5 12h14M12 5l7 7-7 7" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
};

function ModalIcon({ name }: { name: ModalIconName }) {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {modalIcons[name]}
    </svg>
  );
}

/* ---------- leituras do desenho sobre os dados reais ---------- */

/** Prontidão: status, proprietário, WhatsApp e informações publicadas (0 a 1). */
function tenantReadiness(tenant: PlatformTenant): { ratio: number; label: string } {
  const marker = whatsappStateView(tenant.whatsappState).marker;
  let points = 0;
  if (tenant.operationalStatus === 'ACTIVE') points += 1;
  if (tenant.owner) points += 1;
  if (marker === 'ok') points += 1;
  else if (marker === 'verificar') points += 0.5;
  if (tenant.activePlaybookVersion) points += 1;
  const ratio = points / 4;
  return {
    ratio,
    label:
      ratio >= 0.99
        ? 'Pronta para a IA atender'
        : ratio >= 0.5
          ? 'Quase pronta'
          : 'Longe de estar pronta',
  };
}

function ScoreRing({ ratio }: { ratio: number }) {
  const circumference = 2 * Math.PI * 19;
  const color = ratio >= 0.99 ? '#1f9d7a' : ratio >= 0.5 ? '#6e58a8' : '#e3a744';
  return (
    <svg viewBox="0 0 46 46" aria-hidden="true">
      <circle cx="23" cy="23" r="19" fill="none" stroke="#ece9f3" strokeWidth="5" />
      <circle
        cx="23"
        cy="23"
        r="19"
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference.toFixed(1)}
        strokeDashoffset={(circumference * (1 - ratio)).toFixed(1)}
        transform="rotate(-90 23 23)"
        style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(.22,1,.36,1)' }}
      />
      <text
        x="23"
        y="27"
        textAnchor="middle"
        fontSize="11.5"
        fontWeight="800"
        fill="#17212b"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {Math.round(ratio * 100)}%
      </text>
    </svg>
  );
}

type CheckMark = '1' | '0' | 'x';

function CheckRow({ ok, title, text }: { ok: CheckMark; title: string; text: string }) {
  return (
    <div className="pa-chk" data-ok={ok}>
      <span className="pa-chk-status" aria-hidden="true">
        <ModalIcon name={ok === '1' ? 'check' : ok === 'x' ? 'x' : 'alert'} />
      </span>
      <div className="pa-chk-copy">
        <strong>{title}</strong>
        <span>{text}</span>
      </div>
    </div>
  );
}

/** Gasto e teto de IA no Detalhes: `US$ gasto de US$ teto`, ou o gasto com "Sem teto". */
function aiCapText(tenant: PlatformTenant): string {
  const ai = tenant.ai;
  if (!ai) return 'Sem teto';
  const spent = formatUsdMicroUsd(ai.spentMicroUsd);
  return ai.capMicroUsd === null
    ? `${spent} · Sem teto`
    : `${spent} de ${formatUsdMicroUsd(ai.capMicroUsd)}`;
}

/** Texto longo do WhatsApp no Detalhes, como no desenho (`WA`). */
function whatsappLongText(tenant: PlatformTenant): string {
  if (tenant.whatsappState === 'connected') return 'Conectado';
  if (tenant.whatsappState === 'never') return 'Não configurado';
  return 'Número cadastrado · verificar conexão';
}

type InviteDeliveryStatus = NonNullable<PlatformTenant['pendingOwnerInvite']>['deliveryStatus'];

const DELIVERY_LABELS: Record<InviteDeliveryStatus, string> = {
  PENDING: 'Aguardando envio',
  SENT: 'Enviado',
  FAILED: 'Falha no envio',
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** POST /api/platform/tenants/:tenantId/segment com `{ segment }`; vazio limpa (`null`). */
export async function setPlatformTenantSegment(
  tenantId: string,
  segment: string | null,
): Promise<PlatformTenant> {
  let response: Response;
  try {
    response = await apiFetch(`/api/platform/tenants/${tenantId}/segment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ segment }),
    });
  } catch {
    throw new Error('Não foi possível salvar o segmento. Verifique sua conexão.');
  }
  if (!response.ok) throw new Error('Não foi possível salvar o segmento.');
  return (await response.json()) as PlatformTenant;
}

/** Últimos avisos ao proprietário da empresa, do mais novo ao mais antigo (máx. 5). */
export async function fetchPlatformOwnerNotices(tenantId: string): Promise<PlatformOwnerNotice[]> {
  let response: Response;
  try {
    response = await apiFetch(`/api/platform/tenants/${tenantId}/owner-notices`);
  } catch {
    throw new Error('Não foi possível carregar os últimos avisos.');
  }
  if (!response.ok) throw new Error('Não foi possível carregar os últimos avisos.');
  const body = (await response.json().catch(() => null)) as PlatformOwnerNoticesResponse | null;
  return Array.isArray(body?.notices) ? body.notices : [];
}

const ownerNoticeDateFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Sao_Paulo',
});

/** `18/12/2026 12:30`, sempre no horário de Brasília. */
export function formatOwnerNoticeDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Data não informada';
  return ownerNoticeDateFormatter.format(date).replace(',', '');
}

/** Link `wa.me/<dígitos>` do WhatsApp do dono já normalizado (`+<dígitos>`). */
export function ownerWhatsappLink(value: string): string {
  return `https://wa.me/${value.replace(/\D/g, '')}`;
}

/** Número do dono como as pessoas escrevem: `+55 (11) 90000-0000`; fora do BR, o valor guardado. */
export function formatOwnerWhatsapp(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    const national = digits.slice(2);
    const splitAt = national.length === 11 ? 5 : 4;
    return `+55 (${national.slice(0, 2)}) ${national.slice(2, 2 + splitAt)}-${national.slice(2 + splitAt)}`;
  }
  return value.startsWith('+') ? value : `+${digits}`;
}

/* ---------- conteúdo (sem hooks: o controlador guarda o estado) ---------- */

export function EmpresaModaisContent(props: EmpresaModaisContentProps) {
  const { state, busy, manualInviteUrl } = props;

  async function undoStatus(tenant: PlatformTenant): Promise<void> {
    try {
      await reactivatePlatformTenant(tenant.id);
      props.onChanged();
      props.onShowToast({ message: `${tenant.name} foi reativada.`, tone: 'success' });
    } catch (error) {
      props.onShowToast({
        message: errorMessage(error, 'Não foi possível reativar a empresa.'),
        tone: 'danger',
      });
    }
  }

  async function confirmSuspend(tenant: PlatformTenant): Promise<void> {
    if (busy !== null) return;
    props.onSetBusy('status');
    try {
      await suspendPlatformTenant(tenant.id);
      props.onChanged();
      props.onClose();
      props.onShowToast({
        message: `${tenant.name} foi suspensa.`,
        tone: 'info',
        actionLabel: 'Desfazer',
        onAction: () => void undoStatus(tenant),
      });
    } catch (error) {
      props.onShowToast({
        message: errorMessage(error, 'Não foi possível suspender a empresa.'),
        tone: 'danger',
      });
    } finally {
      props.onSetBusy(null);
    }
  }

  /** Reativar é imediato, sem confirmação (D11) e sem desfazer, como no desenho. */
  async function reactivateNow(tenant: PlatformTenant): Promise<void> {
    if (busy !== null) return;
    props.onSetBusy('status');
    try {
      await reactivatePlatformTenant(tenant.id);
      props.onChanged();
      props.onClose();
      props.onShowToast({ message: `${tenant.name} foi reativada.`, tone: 'success' });
    } catch (error) {
      props.onShowToast({
        message: errorMessage(error, 'Não foi possível reativar a empresa.'),
        tone: 'danger',
      });
    } finally {
      props.onSetBusy(null);
    }
  }

  async function applyExemption(
    tenant: PlatformTenant,
    exempt: boolean,
    withUndo: boolean,
  ): Promise<void> {
    try {
      await setPlatformTenantBillingExemption(tenant.id, exempt);
      props.onChanged();
      props.onClose();
      props.onShowToast({
        message: exempt
          ? `${tenant.name} está isenta de cobrança.`
          : `${tenant.name} não está mais isenta de cobrança.`,
        tone: 'success',
        actionLabel: withUndo ? 'Desfazer' : undefined,
        onAction: withUndo ? () => void applyExemption(tenant, !exempt, false) : undefined,
      });
    } catch (error) {
      props.onShowToast({
        message: errorMessage(
          error,
          exempt
            ? 'Não foi possível isentar a empresa de cobrança.'
            : 'Não foi possível remover a isenção de cobrança.',
        ),
        tone: 'danger',
      });
    }
  }

  async function confirmExemption(tenant: PlatformTenant): Promise<void> {
    if (busy !== null) return;
    props.onSetBusy('exemption');
    try {
      await applyExemption(tenant, billingExemptionView(tenant.billingExempt).nextExempt, true);
    } finally {
      props.onSetBusy(null);
    }
  }

  async function confirmEnter(tenant: PlatformTenant): Promise<void> {
    if (busy !== null) return;
    props.onSetBusy('enter');
    try {
      await props.onEnterSupport(tenant.id);
    } catch {
      props.onShowToast({
        message: 'Não foi possível acessar o painel desta empresa. Tente novamente.',
        tone: 'danger',
      });
    } finally {
      props.onSetBusy(null);
    }
  }

  async function resendInvite(tenant: PlatformTenant): Promise<void> {
    const invite = tenant.pendingOwnerInvite;
    if (!invite || busy !== null) return;
    props.onSetBusy('invite');
    try {
      const delivery = await resendPlatformInvitation(invite.id);
      if (delivery.mode === 'manual') {
        props.onSetManualInviteUrl(delivery.url);
        props.onShowToast({ message: 'Novo link gerado. O link anterior não é mais válido.' });
      } else {
        props.onSetManualInviteUrl('');
        props.onShowToast({ message: 'Convite reenviado.', tone: 'success' });
      }
      props.onChanged();
    } catch (error) {
      props.onShowToast({
        message: errorMessage(error, 'Não foi possível renovar o convite.'),
        tone: 'danger',
      });
    } finally {
      props.onSetBusy(null);
    }
  }

  async function revokeInvite(tenant: PlatformTenant): Promise<void> {
    const invite = tenant.pendingOwnerInvite;
    if (!invite || busy !== null) return;
    props.onSetBusy('invite');
    try {
      await revokePlatformInvitation(invite.id);
      props.onSetManualInviteUrl('');
      props.onChanged();
      props.onClose();
      props.onShowToast({ message: 'Convite revogado.', tone: 'success' });
    } catch (error) {
      props.onShowToast({
        message: errorMessage(error, 'Não foi possível revogar o convite.'),
        tone: 'danger',
      });
    } finally {
      props.onSetBusy(null);
    }
  }

  async function copyManualLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(manualInviteUrl);
    } catch {
      // Sem clipboard disponível, o texto continua visível na tela.
    }
  }

  /** Salva o segmento editado inline no Detalhes; texto vazio limpa o segmento (`null`). */
  async function saveSegment(tenant: PlatformTenant): Promise<void> {
    const draft = props.segmentDraft;
    if (draft == null || busy !== null) return;
    props.onSetBusy('segment');
    try {
      const trimmed = draft.trim();
      const updated = await setPlatformTenantSegment(tenant.id, trimmed === '' ? null : trimmed);
      props.onChanged();
      props.onSegmentSaved?.(updated);
    } catch (error) {
      props.onSegmentError?.(errorMessage(error, 'Não foi possível salvar o segmento.'));
    } finally {
      props.onSetBusy(null);
    }
  }

  /** Salva o teto de IA editado inline no Detalhes; texto vazio é sem teto (`null`). */
  async function saveAiCap(tenant: PlatformTenant): Promise<void> {
    const draft = props.aiCapDraft;
    if (draft == null || busy !== null) return;
    const parsed = parseUsdInput(draft);
    if (!parsed.ok) {
      props.onAiCapError?.('Informe um valor válido em US$, ou deixe vazio para sem teto.');
      return;
    }
    props.onSetBusy('ai-cap');
    try {
      const result = await setPlatformTenantAiCap(
        tenant.id,
        parsed.capMicroUsd,
        tenant.ai?.capRevision ?? 0,
      );
      if (result.status === 'ok') {
        props.onChanged();
        props.onAiCapSaved?.({
          ...tenant,
          ai: {
            spentMicroUsd: tenant.ai?.spentMicroUsd ?? 0,
            capMicroUsd: result.capMicroUsd,
            capRevision: result.capRevision,
          },
        });
      } else if (result.status === 'conflict') {
        props.onAiCapError?.(AI_CAP_CONFLICT_MESSAGE);
        try {
          const fresh = (await fetchPlatformTenants()).find((item) => item.id === tenant.id);
          if (fresh) props.onAiCapConflict?.(fresh);
        } catch {
          // Sem a releitura, o aviso de conflito já basta para conferir e salvar de novo.
        }
      } else if (result.status === 'invalid') {
        props.onAiCapError?.('Não foi possível salvar o teto. Confira o valor digitado.');
      } else {
        props.onAiCapError?.('Não foi possível salvar o teto. Tente de novo.');
      }
    } finally {
      props.onSetBusy(null);
    }
  }

  function renderShell(options: {
    size?: 'sm' | 'lg' | 'xl';
    tone?: string;
    icon: ModalIconName;
    title: string;
    subtitle?: string;
    foot: ReactNode;
    body: ReactNode;
  }) {
    const titleId = 'pa-empresa-modal-title';
    return (
      <div className="platform-admin pa-layer" data-empresa-modal>
        <div
          className="pa-layer-backdrop"
          data-close
          onClick={() => {
            if (busy === null) props.onClose();
          }}
        />
        <div
          className="pa-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-size={options.size ?? 'md'}
          data-tone={options.tone ?? 'brand'}
          tabIndex={-1}
        >
          <div className="pa-modal-glow" aria-hidden="true" />
          <div className="pa-modal-head">
            <span className="pa-modal-icon" data-tone={options.tone ?? 'brand'} aria-hidden="true">
              <ModalIcon name={options.icon} />
            </span>
            <div className="pa-modal-titles">
              <h2 id={titleId}>{options.title}</h2>
              {options.subtitle ? <p>{options.subtitle}</p> : null}
            </div>
            <button
              type="button"
              className="pa-icon-button pa-modal-close"
              aria-label="Fechar"
              disabled={busy !== null}
              onClick={() => props.onClose()}
            >
              <ModalIcon name="x" />
            </button>
          </div>
          <div className="pa-modal-body">{options.body}</div>
          <div className="pa-modal-foot">{options.foot}</div>
        </div>
      </div>
    );
  }

  function renderDetails(tenant: PlatformTenant) {
    const suspended = tenant.operationalStatus === 'SUSPENDED';
    const readiness = tenantReadiness(tenant);
    const exemption = billingExemptionView(tenant.billingExempt);
    const group = props.tenants ? sameNameTenants(tenant, props.tenants) : [];
    const others = group.filter((other) => other.id !== tenant.id);
    const invite = tenant.pendingOwnerInvite;
    const inviteBusy = busy === 'invite';

    const body = (
      <>
        <div className="pa-det-top">
          <span
            className="pa-co-av"
            style={
              {
                '--c': tenantAvatarColor(tenant.id),
                '--st': suspended ? '#b34444' : '#1f9d7a',
              } as CSSProperties
            }
            aria-hidden="true"
          >
            {platformInitials(tenant.name)}
          </span>
          <div className="pa-det-top-copy">
            <strong>{tenant.name}</strong>
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span className="ui-badge" data-tone={suspended ? 'danger' : 'success'}>
                {suspended ? 'Suspensa' : 'Ativa'}
              </span>
              {tenant.billingExempt ? (
                <span className="ui-badge" data-tone="brand">
                  Isenta de cobrança
                </span>
              ) : null}
              <span className="pa-co-id" style={{ alignSelf: 'center' }}>
                {tenant.slug}
              </span>
            </span>
          </div>
        </div>

        <div className="pa-score">
          <ScoreRing ratio={readiness.ratio} />
          <div className="pa-score-copy">
            <strong>{readiness.label}</strong>
            <span>Status, proprietário, WhatsApp e informações publicadas.</span>
          </div>
        </div>

        <div className="pa-checks">
          <CheckRow
            ok={suspended ? 'x' : '1'}
            title="Status"
            text={suspended ? 'Suspensa: a empresa não usa a Pulso até ser reativada' : 'Ativa'}
          />
          <CheckRow
            ok={tenant.owner ? '1' : 'x'}
            title="Proprietário"
            text={tenant.owner?.displayName ?? tenant.owner?.email ?? 'Sem proprietário ativo'}
          />
          <CheckRow
            ok={
              whatsappStateView(tenant.whatsappState).marker === 'ok'
                ? '1'
                : whatsappStateView(tenant.whatsappState).marker === 'verificar'
                  ? '0'
                  : 'x'
            }
            title="WhatsApp"
            text={whatsappLongText(tenant)}
          />
          <CheckRow
            ok={tenant.activePlaybookVersion ? '1' : '0'}
            title="Informações da empresa"
            text={
              tenant.activePlaybookVersion
                ? `Publicadas · ${tenant.activePlaybookVersion}`
                : 'Não publicadas'
            }
          />
          <CheckRow
            ok={
              tenant.billing.state === 'paused'
                ? 'x'
                : tenant.billing.state === 'pending' || tenant.billing.state === 'canceled'
                  ? '0'
                  : '1'
            }
            title="Cobrança"
            text={billingStateView(tenant.billing).label}
          />
        </div>

        <div className="pa-checks">
          {props.aiCapDraft != null ? (
            <div className="pa-chk">
              <div className="pa-chk-copy">
                <strong>Teto de IA no mês</strong>
                <input
                  className="ui-input"
                  aria-label="Teto de IA no mês em US$"
                  name="aiCap"
                  autoComplete="off"
                  autoFocus
                  inputMode="decimal"
                  placeholder="Sem teto"
                  value={props.aiCapDraft}
                  disabled={busy !== null}
                  onChange={(event) => props.onAiCapDraftChange?.(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void saveAiCap(tenant);
                  }}
                />
                {props.aiCapError ? (
                  <span className="ui-field-error" role="alert">
                    {props.aiCapError}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="ui-button"
                data-variant="primary"
                data-size="sm"
                disabled={busy !== null}
                onClick={() => void saveAiCap(tenant)}
              >
                {busy === 'ai-cap' ? 'Salvando…' : 'Salvar'}
              </button>
              <button
                type="button"
                className="ui-button"
                data-variant="ghost"
                data-size="sm"
                disabled={busy !== null}
                onClick={() => props.onAiCapCancel?.()}
              >
                Cancelar
              </button>
            </div>
          ) : (
            <div className="pa-chk">
              <div className="pa-chk-copy">
                <strong>Teto de IA no mês</strong>
                <span>{aiCapText(tenant)}</span>
              </div>
              <button
                type="button"
                className="ui-button"
                data-variant="soft"
                data-size="sm"
                disabled={busy !== null}
                aria-label="Alterar teto de IA no mês"
                onClick={() =>
                  props.onAiCapEditStart?.(
                    tenant.ai?.capMicroUsd == null ? '' : usdInputValue(tenant.ai.capMicroUsd),
                  )
                }
              >
                Alterar teto
              </button>
            </div>
          )}
          {props.segmentDraft != null ? (
            <div className="pa-chk">
              <div className="pa-chk-copy">
                <strong>Segmento</strong>
                <input
                  className="ui-input"
                  aria-label="Segmento"
                  name="segment"
                  autoComplete="off"
                  autoFocus
                  maxLength={60}
                  value={props.segmentDraft}
                  disabled={busy !== null}
                  onChange={(event) => props.onSegmentDraftChange?.(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void saveSegment(tenant);
                  }}
                />
                {props.segmentError ? (
                  <span className="ui-field-error" role="alert">
                    {props.segmentError}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="ui-button"
                data-variant="primary"
                data-size="sm"
                disabled={busy !== null}
                onClick={() => void saveSegment(tenant)}
              >
                {busy === 'segment' ? 'Salvando…' : 'Salvar'}
              </button>
              <button
                type="button"
                className="ui-button"
                data-variant="ghost"
                data-size="sm"
                disabled={busy !== null}
                onClick={() => props.onSegmentCancel?.()}
              >
                Cancelar
              </button>
            </div>
          ) : (
            <div className="pa-chk">
              <div className="pa-chk-copy">
                <strong>Segmento</strong>
                <span>{tenant.segment ?? 'Não informado'}</span>
              </div>
              <button
                type="button"
                className="ui-button"
                data-variant="soft"
                data-size="sm"
                disabled={busy !== null}
                onClick={() => props.onSegmentEditStart?.(tenant.segment ?? '')}
              >
                Editar segmento
              </button>
            </div>
          )}
          {tenant.ownerWhatsapp ? (
            <div className="pa-chk">
              <div className="pa-chk-copy">
                <strong>WhatsApp do proprietário</strong>
                <span>{formatOwnerWhatsapp(tenant.ownerWhatsapp)}</span>
              </div>
              <a
                className="ui-button"
                data-variant="soft"
                data-size="sm"
                href={ownerWhatsappLink(tenant.ownerWhatsapp)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Abrir conversa
              </a>
            </div>
          ) : null}
        </div>

        <div className="pa-modal-section">
          <h3>Últimos avisos ao proprietário</h3>
          {props.ownerNoticesFailed ? (
            <p className="pa-lead">Não foi possível carregar os últimos avisos.</p>
          ) : props.ownerNotices === undefined ? (
            <p className="pa-lead">Carregando avisos…</p>
          ) : props.ownerNotices.length === 0 ? (
            <p className="pa-lead">Nenhum aviso enviado.</p>
          ) : (
            props.ownerNotices.map((notice, index) => (
              <div className="pa-chk" key={`${notice.createdAt}-${index}`}>
                <div className="pa-chk-copy">
                  <strong>
                    <time dateTime={notice.createdAt}>
                      {formatOwnerNoticeDate(notice.createdAt)}
                    </time>
                  </strong>
                  <span>{notice.excerpt}</span>
                </div>
              </div>
            ))
          )}
        </div>

        {invite ? (
          <div className="pa-modal-section">
            <h3>Convite do proprietário</h3>
            <div className="pa-chk" data-ok={invite.deliveryStatus === 'FAILED' ? 'x' : '0'}>
              <span className="pa-chk-status" aria-hidden="true">
                <ModalIcon name="clock" />
              </span>
              <div className="pa-chk-copy">
                <strong>{invite.email}</strong>
                <span>
                  {`Válido até ${new Date(invite.expiresAt).toLocaleDateString('pt-BR')} · ${DELIVERY_LABELS[invite.deliveryStatus]}`}
                </span>
              </div>
            </div>
            {manualInviteUrl ? (
              <div className="pa-invite">
                <span>Link do convite</span>
                <code>{manualInviteUrl}</code>
                <button
                  type="button"
                  className="ui-button"
                  data-variant="soft"
                  data-size="sm"
                  onClick={() => void copyManualLink()}
                >
                  Copiar link
                </button>
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ui-button"
                data-variant="soft"
                data-size="sm"
                disabled={inviteBusy}
                onClick={() => void resendInvite(tenant)}
              >
                Renovar convite
              </button>
              <button
                type="button"
                className="ui-button"
                data-variant="danger-ghost"
                data-size="sm"
                disabled={inviteBusy}
                onClick={() => void revokeInvite(tenant)}
              >
                Revogar convite
              </button>
            </div>
          </div>
        ) : null}

        {others.length > 0 ? (
          <div className="pa-notice" data-tone="info">
            <span className="pa-notice-icon" aria-hidden="true">
              <ModalIcon name="copy" />
            </span>
            <div className="pa-notice-copy">
              <strong>Existe outra empresa com o mesmo nome</strong>
              <span>
                {others
                  .map(
                    (other) =>
                      `${other.slug} · ${other.operationalStatus === 'SUSPENDED' ? 'suspensa' : 'ativa'}`,
                  )
                  .join(', ')}
              </span>
            </div>
            <button
              type="button"
              className="ui-button"
              data-variant="soft"
              data-size="sm"
              onClick={() => props.onNavigate({ kind: 'compare', tenants: group })}
            >
              Comparar
            </button>
          </div>
        ) : null}

        <div className="pa-danger-zone">
          <div className="pa-danger-zone-copy">
            <strong>{suspended ? 'Reativar empresa' : 'Suspender empresa'}</strong>
            <span>
              {suspended
                ? 'A empresa volta a usar a Pulso.'
                : 'A empresa perde o acesso até você reativar.'}
            </span>
          </div>
          {suspended ? (
            <button
              type="button"
              className="ui-button"
              data-variant="soft"
              data-size="sm"
              disabled={busy !== null}
              onClick={() => void reactivateNow(tenant)}
            >
              {busy === 'status' ? 'Salvando…' : 'Reativar'}
            </button>
          ) : (
            <button
              type="button"
              className="ui-button"
              data-variant="danger-ghost"
              data-size="sm"
              disabled={busy !== null}
              onClick={() => props.onNavigate({ kind: 'suspend', tenant })}
            >
              Suspender
            </button>
          )}
        </div>
      </>
    );

    return renderShell({
      size: 'lg',
      icon: 'building',
      title: 'Detalhes da empresa',
      subtitle: 'Tudo o que o suporte precisa saber antes de entrar.',
      body,
      foot: (
        <>
          <button
            type="button"
            className="ui-button"
            data-variant="ghost"
            disabled={busy !== null}
            onClick={() => props.onNavigate({ kind: 'exemption', tenant })}
          >
            {exemption.action}
          </button>
          <button
            type="button"
            className="ui-button"
            data-variant="primary"
            disabled={busy !== null}
            onClick={() => props.onNavigate({ kind: 'enter', tenant })}
          >
            <ModalIcon name="arrowR" />
            Acessar painel
          </button>
        </>
      ),
    });
  }

  function renderCompare(tenants: PlatformTenant[]) {
    const rows: { label: string; value: (tenant: PlatformTenant) => string }[] = [
      {
        label: 'Status',
        value: (tenant) => (tenant.operationalStatus === 'SUSPENDED' ? 'Suspensa' : 'Ativa'),
      },
      {
        label: 'Proprietário',
        value: (tenant) => tenant.owner?.displayName ?? tenant.owner?.email ?? 'Sem proprietário',
      },
      { label: 'WhatsApp', value: (tenant) => whatsappStateView(tenant.whatsappState).label },
      {
        label: 'Informações',
        value: (tenant) => tenant.activePlaybookVersion ?? 'Não publicadas',
      },
      {
        label: 'Cobrança',
        value: (tenant) => billingStateView(tenant.billing).label,
      },
    ];
    const gridStyle: CSSProperties = {
      display: 'grid',
      gridTemplateColumns: `120px repeat(${tenants.length}, minmax(0, 1fr))`,
    };
    const suspendedNoOwner = tenants.find(
      (tenant) => tenant.operationalStatus === 'SUSPENDED' && !tenant.owner,
    );

    const body = (
      <>
        <p className="pa-lead">Lado a lado, para você decidir se são a mesma empresa.</p>
        <div className="pa-table" style={{ boxShadow: 'inset 0 0 0 1px var(--ui-line-soft)' }}>
          <div className="pa-thead" style={gridStyle}>
            <span />
            {tenants.map((tenant) => (
              <span key={tenant.id}>{tenant.slug}</span>
            ))}
          </div>
          {rows.map((row) => {
            const values = tenants.map(row.value);
            const diff = values.some((value) => value !== values[0]);
            return (
              <div
                key={row.label}
                className="pa-trow"
                style={{ ...gridStyle, cursor: 'default', minHeight: 48 }}
              >
                <span className="pa-compare-label">{row.label}</span>
                {values.map((value, index) => (
                  <span
                    key={`${row.label}-${index}`}
                    className={diff ? 'pa-compare-diff' : 'pa-compare-same'}
                  >
                    {value}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
        <p className="ui-field-hint">Em negrito, o que é diferente entre elas.</p>
      </>
    );

    return renderShell({
      size: 'xl',
      tone: 'info',
      icon: 'copy',
      title: 'Empresas com o mesmo nome',
      subtitle: tenants[0]?.name ?? '',
      body,
      foot: (
        <>
          <button
            type="button"
            className="ui-button"
            data-variant="ghost"
            onClick={() => props.onClose()}
          >
            Fechar
          </button>
          {suspendedNoOwner ? (
            <button
              type="button"
              className="ui-button"
              data-variant="soft"
              onClick={() => props.onNavigate({ kind: 'details', tenant: suspendedNoOwner })}
            >
              Abrir a suspensa
            </button>
          ) : null}
        </>
      ),
    });
  }

  function renderSuspend(tenant: PlatformTenant) {
    return renderShell({
      size: 'sm',
      tone: 'danger',
      icon: 'alert',
      title: `Suspender ${tenant.name}?`,
      body: (
        <p className="pa-lead">
          A empresa perde o acesso à Pulso até você reativar. Você pode reativar a qualquer momento.
        </p>
      ),
      foot: (
        <>
          <button
            type="button"
            className="ui-button"
            data-variant="ghost"
            data-autofocus
            disabled={busy !== null}
            onClick={() => props.onClose()}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="ui-button"
            data-variant="danger"
            disabled={busy !== null}
            onClick={() => void confirmSuspend(tenant)}
          >
            {busy === 'status' ? 'Salvando…' : 'Suspender empresa'}
          </button>
        </>
      ),
    });
  }

  function renderExemption(tenant: PlatformTenant) {
    const view = billingExemptionView(tenant.billingExempt);
    // Isentar vale na hora; remover abre a tolerância paga pelo servidor em 5 dias.
    const text = tenant.billingExempt
      ? `${tenant.name} volta a ter cobrança normal. A empresa ganha 5 dias de tolerância para assinar antes de a IA pausar.`
      : `${tenant.name} fica isenta de cobrança: a IA continua respondendo mesmo sem assinatura.`;
    return renderShell({
      size: 'sm',
      tone: tenant.billingExempt ? 'warning' : 'brand',
      icon: 'money',
      title: tenant.billingExempt ? 'Remover a isenção?' : 'Isentar de cobrança?',
      body: <p className="pa-lead">{text}</p>,
      foot: (
        <>
          <button
            type="button"
            className="ui-button"
            data-variant="ghost"
            data-autofocus
            disabled={busy !== null}
            onClick={() => props.onClose()}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="ui-button"
            data-variant="primary"
            disabled={busy !== null}
            onClick={() => void confirmExemption(tenant)}
          >
            {busy === 'exemption' ? 'Salvando…' : view.action}
          </button>
        </>
      ),
    });
  }

  function renderEnter(tenant: PlatformTenant) {
    const suspended = tenant.operationalStatus === 'SUSPENDED';
    return renderShell({
      size: 'sm',
      icon: 'shield',
      title: 'Entrar como suporte',
      subtitle: tenant.name,
      body: (
        <>
          <p className="pa-lead">
            {`Você vai abrir o painel da ${tenant.name} como suporte. O que fizer lá vale para a empresa.`}
          </p>
          {suspended ? (
            <CheckRow
              ok="x"
              title="Empresa suspensa"
              text="Você entra para consultar. A empresa continua sem acesso."
            />
          ) : null}
        </>
      ),
      foot: (
        <>
          <button
            type="button"
            className="ui-button"
            data-variant="ghost"
            disabled={busy !== null}
            onClick={() => props.onClose()}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="ui-button"
            data-variant="primary"
            data-autofocus
            disabled={busy !== null}
            onClick={() => void confirmEnter(tenant)}
          >
            <ModalIcon name="arrowR" />
            {busy === 'enter' ? 'Abrindo…' : 'Abrir painel'}
          </button>
        </>
      ),
    });
  }

  const layer = !state
    ? null
    : state.kind === 'details'
      ? renderDetails(state.tenant)
      : state.kind === 'compare'
        ? renderCompare(state.tenants)
        : state.kind === 'suspend'
          ? renderSuspend(state.tenant)
          : state.kind === 'exemption'
            ? renderExemption(state.tenant)
            : renderEnter(state.tenant);

  return (
    <>
      {layer}
      {props.toast ? (
        <div className="platform-admin pa-toast-region">
          <div className="pa-toast" data-tone={props.toast.tone} role="status">
            <span>{props.toast.message}</span>
            {props.toast.actionLabel && props.toast.onAction ? (
              <button
                type="button"
                onClick={() => {
                  props.toast?.onAction?.();
                  props.onDismissToast();
                }}
              >
                {props.toast.actionLabel}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

/* ---------- controlador: foco preso, Escape e retorno ao abridor ---------- */

function focusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

export function EmpresaModais(props: EmpresaModaisProps) {
  const {
    state,
    onClose,
    onChanged,
    onEnterSupport,
    tenants,
    onOpenDetails,
    onOpenCompare,
    onRequestSuspend,
    onRequestExemption,
    onRequestEnter,
  } = props;

  const [internalState, setInternalState] = useState<EmpresaModaisState | null>(state);
  const [prevState, setPrevState] = useState<EmpresaModaisProps['state']>(state);
  // O pai é a fonte quando troca o estado; as trocas internas moram aqui.
  if (state !== prevState) {
    setPrevState(state);
    setInternalState(state);
  }

  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<EmpresaModalToast | null>(null);
  const [manualInviteUrl, setManualInviteUrl] = useState('');
  // Edição inline do segmento no Detalhes: `null` = fora da edição.
  const [segmentDraft, setSegmentDraft] = useState<string | null>(null);
  const [segmentError, setSegmentError] = useState('');
  // Edição inline do teto de IA no Detalhes: `null` = fora da edição.
  const [aiCapDraft, setAiCapDraft] = useState<string | null>(null);
  const [aiCapError, setAiCapError] = useState('');
  // Últimos avisos ao proprietário buscados ao abrir o Detalhes desta empresa.
  const [ownerNotices, setOwnerNotices] = useState<PlatformOwnerNotice[] | undefined>(undefined);
  const [ownerNoticesFailed, setOwnerNoticesFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  const busyRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((next: EmpresaModalToast) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(next);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  const closeModal = useCallback(() => {
    setManualInviteUrl('');
    setSegmentDraft(null);
    setSegmentError('');
    setAiCapDraft(null);
    setAiCapError('');
    setOwnerNotices(undefined);
    setOwnerNoticesFailed(false);
    setInternalState(null);
    onClose();
  }, [onClose]);

  const startSegmentEdit = useCallback((initial: string) => {
    setSegmentError('');
    setSegmentDraft(initial);
  }, []);

  const changeSegmentDraft = useCallback((value: string) => {
    setSegmentDraft(value);
    setSegmentError('');
  }, []);

  const cancelSegmentEdit = useCallback(() => {
    setSegmentDraft(null);
    setSegmentError('');
  }, []);

  /** O servidor devolve a empresa salva: o Detalhes passa a mostrar o segmento novo. */
  const handleSegmentSaved = useCallback((updated: PlatformTenant) => {
    setSegmentDraft(null);
    setSegmentError('');
    setInternalState((current) =>
      current?.kind === 'details' ? { kind: 'details', tenant: updated } : current,
    );
  }, []);

  const startAiCapEdit = useCallback((initial: string) => {
    setAiCapError('');
    setAiCapDraft(initial);
  }, []);

  const changeAiCapDraft = useCallback((value: string) => {
    setAiCapDraft(value);
    setAiCapError('');
  }, []);

  const cancelAiCapEdit = useCallback(() => {
    setAiCapDraft(null);
    setAiCapError('');
  }, []);

  /** A edição salvou: o Detalhes passa a mostrar o teto novo (com a revisão nova). */
  const handleAiCapSaved = useCallback((updated: PlatformTenant) => {
    setAiCapDraft(null);
    setAiCapError('');
    setInternalState((current) =>
      current?.kind === 'details' ? { kind: 'details', tenant: updated } : current,
    );
  }, []);

  /** 409: a empresa recém-lida troca a revisão; a edição continua para conferir e salvar de novo. */
  const handleAiCapConflict = useCallback((fresh: PlatformTenant) => {
    setInternalState((current) =>
      current?.kind === 'details' ? { kind: 'details', tenant: fresh } : current,
    );
    setAiCapError(AI_CAP_CONFLICT_MESSAGE);
  }, []);

  const navigate = useCallback(
    (next: EmpresaModaisState) => {
      setInternalState(next);
      if (next.kind === 'compare') onOpenCompare?.(next.tenants);
      else if (next.kind === 'details') onOpenDetails?.(next.tenant);
      else if (next.kind === 'suspend') onRequestSuspend?.(next.tenant);
      else if (next.kind === 'exemption') onRequestExemption?.(next.tenant);
      else onRequestEnter?.(next.tenant);
    },
    [onOpenCompare, onOpenDetails, onRequestEnter, onRequestExemption, onRequestSuspend],
  );

  const modalKey = !internalState
    ? null
    : internalState.kind === 'compare'
      ? `compare:${internalState.tenants.map((tenant) => tenant.id).join(',')}`
      : `${internalState.kind}:${internalState.tenant.id}`;

  // Trocar de empresa/modal encerra qualquer edição de segmento ou teto em curso.
  useEffect(() => {
    setSegmentDraft(null);
    setSegmentError('');
    setAiCapDraft(null);
    setAiCapError('');
  }, [modalKey]);

  const detailsTenantId = internalState?.kind === 'details' ? internalState.tenant.id : null;

  // Ao abrir o Detalhes, busca os últimos avisos desta empresa; trocar de
  // empresa cancela a busca anterior e a falha não derruba o resto do modal.
  useEffect(() => {
    if (detailsTenantId === null) {
      setOwnerNotices(undefined);
      setOwnerNoticesFailed(false);
      return;
    }
    let cancelled = false;
    setOwnerNotices(undefined);
    setOwnerNoticesFailed(false);
    fetchPlatformOwnerNotices(detailsTenantId)
      .then((notices) => {
        if (!cancelled) setOwnerNotices(notices);
      })
      .catch(() => {
        if (!cancelled) setOwnerNoticesFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [detailsTenantId]);

  // Ao abrir (ou trocar de modal), o foco entra no alvo marcado; Tab circula
  // dentro da caixa e Escape fecha, sem fechar durante uma ação em curso.
  useEffect(() => {
    if (!internalState) return;
    if (openerRef.current === null) openerRef.current = document.activeElement;
    const root = rootRef.current;
    if (!root) return;
    const target =
      root.querySelector<HTMLElement>('[data-autofocus]') ??
      focusableElements(root)[0] ??
      root.querySelector<HTMLElement>('.pa-modal');
    target?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (busyRef.current === null) closeModal();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableElements(root);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeModal, internalState, modalKey]);

  // Ao fechar de vez, o foco volta para quem abriu o modal.
  useEffect(() => {
    if (internalState) return;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener instanceof HTMLElement && document.contains(opener)) {
      opener.focus({ preventScroll: true });
    }
  }, [internalState]);

  return (
    <div ref={rootRef} data-empresa-modais>
      <EmpresaModaisContent
        state={internalState}
        tenants={tenants}
        busy={busy}
        toast={toast}
        manualInviteUrl={manualInviteUrl}
        onClose={closeModal}
        onChanged={onChanged}
        onEnterSupport={onEnterSupport}
        onNavigate={navigate}
        onShowToast={showToast}
        onDismissToast={dismissToast}
        onSetBusy={setBusy}
        onSetManualInviteUrl={setManualInviteUrl}
        segmentDraft={segmentDraft}
        segmentError={segmentError || undefined}
        ownerNotices={ownerNotices}
        ownerNoticesFailed={ownerNoticesFailed}
        onSegmentEditStart={startSegmentEdit}
        onSegmentDraftChange={changeSegmentDraft}
        onSegmentCancel={cancelSegmentEdit}
        onSegmentSaved={handleSegmentSaved}
        onSegmentError={setSegmentError}
        aiCapDraft={aiCapDraft}
        aiCapError={aiCapError || undefined}
        onAiCapEditStart={startAiCapEdit}
        onAiCapDraftChange={changeAiCapDraft}
        onAiCapCancel={cancelAiCapEdit}
        onAiCapSaved={handleAiCapSaved}
        onAiCapConflict={handleAiCapConflict}
        onAiCapError={setAiCapError}
      />
    </div>
  );
}
