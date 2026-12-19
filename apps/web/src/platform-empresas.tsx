import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { apiFetch } from './api.js';
import { platformInitials } from './platform-shell.js';
import type {
  PlatformBillingSummary,
  PlatformInvitationDelivery,
  PlatformPageKey,
  PlatformTenant,
  PlatformWhatsAppState,
} from './platform-types.js';

/** Título e subtítulo que o `PlatformShell` mostra para esta página. */
export const EMPRESAS_PAGE_META = {
  title: 'Empresas',
  subtitle: 'Contas de clientes, proprietários e acesso de suporte.',
} as const;

export type BillingStateTone = 'brand' | 'info' | 'success' | 'warning' | 'danger' | 'neutral';

/** Rótulo e tom do estado real da cobrança: a única tradução dos 7 estados. */
export function billingStateView(billing: PlatformBillingSummary): {
  label: string;
  tone: BillingStateTone;
} {
  switch (billing.state) {
    case 'exempt':
      return { label: 'Isenta de cobrança', tone: 'brand' };
    case 'trial': {
      const daysLeft = billing.daysLeft ?? 7;
      return {
        label:
          daysLeft === 1 ? 'Teste grátis · falta 1 dia' : `Teste grátis · faltam ${daysLeft} dias`,
        tone: 'info',
      };
    }
    case 'active':
      return { label: 'Em dia', tone: 'success' };
    case 'pending':
      return { label: 'Pagamento pendente', tone: 'warning' };
    case 'paused':
      return { label: 'IA pausada por atraso', tone: 'danger' };
    case 'canceled':
      return { label: 'Cancelada', tone: 'neutral' };
    case 'normal':
      return { label: 'Cobrança normal', tone: 'neutral' };
  }
}

/** Ação de isentar/remover a partir do booleano legado; o rótulo vem de `billingStateView`. */
export function billingExemptionView(exempt: boolean) {
  return {
    state: billingStateView({
      state: exempt ? 'exempt' : 'normal',
      daysLeft: null,
      graceEndsAt: null,
    }).label,
    action: exempt ? 'Remover isenção' : 'Isentar de cobrança',
    nextExempt: !exempt,
  };
}

/** Escreve `text` no clipboard; `false` quando o navegador não deixa. */
export async function copyTextToClipboard(
  text: string,
  writeText: (text: string) => Promise<void> = (value) => navigator.clipboard.writeText(value),
): Promise<boolean> {
  try {
    await writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copia o ID da empresa e avisa pelo toast: o sucesso só aparece depois que a
 * escrita resolve; quando falha, o erro traz o ID para copiar à mão.
 */
export async function copyTenantIdToClipboard(
  id: string,
  showToast: (message: string, tone?: 'success' | 'danger' | 'info') => void,
  writeText?: (text: string) => Promise<void>,
): Promise<boolean> {
  const copied = await copyTextToClipboard(id, writeText);
  if (copied) showToast(`ID ${id} copiado.`);
  else showToast(`Não deu para copiar o ID. Copie à mão: ${id}`, 'danger');
  return copied;
}

export type WhatsAppStateMarker = 'ok' | 'verificar' | 'nenhum';

/** Mapa do estado fino do WhatsApp para o rótulo e a bolinha do desenho (D9). */
export function whatsappStateView(state: PlatformWhatsAppState): {
  label: string;
  marker: WhatsAppStateMarker;
} {
  if (state === 'connected') return { label: 'Conectado', marker: 'ok' };
  if (state === 'never') return { label: 'Não configurado', marker: 'nenhum' };
  return { label: 'Verificar conexão', marker: 'verificar' };
}

export type EmpresasFilter = 'todas' | 'ativa' | 'suspensa' | 'isenta' | 'atencao';
export type EmpresasSort = 'atencao' | 'nome' | 'recentes';

export const EMPRESAS_FILTERS: readonly { key: EmpresasFilter; label: string }[] = [
  { key: 'todas', label: 'Todas' },
  { key: 'ativa', label: 'Ativas' },
  { key: 'suspensa', label: 'Suspensas' },
  { key: 'isenta', label: 'Isentas' },
  { key: 'atencao', label: 'Precisam de atenção' },
];

const EMPRESAS_HEALTH: readonly {
  key: EmpresasFilter;
  label: string;
  dot: string;
  sub: string;
}[] = [
  { key: 'todas', label: 'Empresas', dot: '#6e58a8', sub: 'no total' },
  { key: 'ativa', label: 'Ativas', dot: '#1f9d7a', sub: 'usando a Pulso' },
  { key: 'suspensa', label: 'Suspensas', dot: '#b34444', sub: 'sem acesso' },
  { key: 'isenta', label: 'Isentas', dot: '#8b74cb', sub: 'sem cobrança' },
  { key: 'atencao', label: 'Precisam de atenção', dot: '#e3a744', sub: 'algo a resolver' },
];

/** Empresas com o mesmo nome (a própria incluída), sem diferenciar maiúsculas. */
export function sameNameTenants(
  tenant: PlatformTenant,
  tenants: readonly PlatformTenant[],
): PlatformTenant[] {
  const name = tenant.name.trim().toLowerCase();
  return tenants.filter((other) => other.name.trim().toLowerCase() === name);
}

export type TenantProblemTone = 'danger' | 'warning' | 'info';
export type TenantProblem = { tone: TenantProblemTone; key: string; label: string };

/** Problema do teto de IA da empresa: warning a partir de 80%, danger no teto. */
export function tenantAiCapProblem(tenant: PlatformTenant): TenantProblem | null {
  const ai = tenant.ai;
  if (!ai || ai.capMicroUsd === null) return null;
  if (ai.capMicroUsd === 0 || ai.spentMicroUsd >= ai.capMicroUsd)
    return { tone: 'danger', key: 'ia-teto', label: 'IA no teto' };
  if (ai.spentMicroUsd * 5 >= ai.capMicroUsd * 4)
    return { tone: 'warning', key: 'ia-teto', label: 'IA em 80% do teto' };
  return null;
}

/** Problemas da empresa, do mais grave ao mais leve, como no desenho. */
export function tenantProblems(
  tenant: PlatformTenant,
  tenants: readonly PlatformTenant[],
): TenantProblem[] {
  const problems: TenantProblem[] = [];
  if (tenant.operationalStatus === 'SUSPENDED')
    problems.push({ tone: 'danger', key: 'suspensa', label: 'Empresa suspensa' });
  if (!tenant.owner)
    problems.push({ tone: 'danger', key: 'dono', label: 'Sem proprietário ativo' });
  if (tenant.whatsappState === 'attention' || tenant.whatsappState === 'disconnected')
    problems.push({ tone: 'warning', key: 'wa', label: 'WhatsApp a verificar' });
  if (tenant.whatsappState === 'never')
    problems.push({ tone: 'warning', key: 'wa0', label: 'WhatsApp não configurado' });
  if (!tenant.activePlaybookVersion)
    problems.push({ tone: 'warning', key: 'info', label: 'Informações não publicadas' });
  if (tenant.billing.state === 'pending')
    problems.push({ tone: 'warning', key: 'cobranca-pendente', label: 'Pagamento pendente' });
  if (tenant.billing.state === 'paused')
    problems.push({ tone: 'danger', key: 'cobranca-pausada', label: 'IA pausada por atraso' });
  const aiProblem = tenantAiCapProblem(tenant);
  if (aiProblem) problems.push(aiProblem);
  if (sameNameTenants(tenant, tenants).length > 1)
    problems.push({ tone: 'info', key: 'dup', label: 'Nome repetido em outra empresa' });
  return problems;
}

/** Urgência para "Mais urgentes primeiro": danger 10, warning 3, info 1. */
export function tenantUrgencyScore(
  tenant: PlatformTenant,
  tenants: readonly PlatformTenant[],
): number {
  return tenantProblems(tenant, tenants).reduce(
    (sum, problem) => sum + (problem.tone === 'danger' ? 10 : problem.tone === 'warning' ? 3 : 1),
    0,
  );
}

export function tenantMatchesFilter(
  tenant: PlatformTenant,
  tenants: readonly PlatformTenant[],
  filter: EmpresasFilter,
): boolean {
  if (filter === 'todas') return true;
  if (filter === 'ativa') return tenant.operationalStatus === 'ACTIVE';
  if (filter === 'suspensa') return tenant.operationalStatus === 'SUSPENDED';
  if (filter === 'isenta') return tenant.billingExempt;
  return tenantProblems(tenant, tenants).some((problem) => problem.tone !== 'info');
}

/** Busca casa nome, proprietário (nome ou e-mail), slug e ID. */
export function tenantMatchesSearch(tenant: PlatformTenant, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const fields = [
    tenant.name,
    tenant.slug,
    tenant.id,
    tenant.owner?.displayName ?? '',
    tenant.owner?.email ?? '',
  ];
  return fields.some((field) => field.toLowerCase().includes(q));
}

export function tenantFilterCounts(
  tenants: readonly PlatformTenant[],
): Record<EmpresasFilter, number> {
  return {
    todas: tenants.length,
    ativa: tenants.filter((tenant) => tenantMatchesFilter(tenant, tenants, 'ativa')).length,
    suspensa: tenants.filter((tenant) => tenantMatchesFilter(tenant, tenants, 'suspensa')).length,
    isenta: tenants.filter((tenant) => tenant.billingExempt).length,
    atencao: tenants.filter((tenant) => tenantMatchesFilter(tenant, tenants, 'atencao')).length,
  };
}

/** Lista visível depois do filtro, da busca e da ordenação escolhida. */
export function visibleTenants(
  tenants: readonly PlatformTenant[],
  filter: EmpresasFilter,
  query: string,
  sort: EmpresasSort,
): PlatformTenant[] {
  const visible = tenants.filter(
    (tenant) => tenantMatchesFilter(tenant, tenants, filter) && tenantMatchesSearch(tenant, query),
  );
  if (sort === 'nome')
    return visible.sort(
      (a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id),
    );
  if (sort === 'recentes') return visible.sort((a, b) => b.id.localeCompare(a.id));
  return visible.sort((a, b) => tenantUrgencyScore(b, tenants) - tenantUrgencyScore(a, tenants));
}

/** Selo da barra lateral: o mesmo total do cartão "Precisam de atenção". */
export function sidebarAttentionCount(tenants: readonly PlatformTenant[]): number {
  return tenantFilterCounts(tenants).atencao;
}

const AVATAR_COLORS = ['#6e58a8', '#3f7a6a', '#b5607e', '#4f6fb0', '#9a6a3c', '#5b4794'];

/** Cor do avatar da empresa pelo hash do ID, como no desenho. */
export function tenantAvatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export type EmpresasRadarAction = 'compare' | 'verify' | 'details' | 'filter' | 'kapso';
export type EmpresasRadarItem = {
  key: string;
  tone: TenantProblemTone;
  icon: EmpresasIconName;
  title: string;
  subtitle: string;
  actionLabel: string;
  action: EmpresasRadarAction;
  /** Empresas do aviso: o grupo comparado ou as alvo da ação. */
  tenants: PlatformTenant[];
};

/**
 * Itens do radar "Precisa de você", derivados da lista real de empresas.
 * Com a reserva Kapso sabida (`kapsoFreeCount`), o aviso da reserva entra
 * no topo quando ela está vazia ou com uma conta só, como no desenho.
 */
export function buildRadarItems(
  tenants: readonly PlatformTenant[],
  dismissedKeys: readonly string[] = [],
  kapsoFreeCount?: number | null,
): EmpresasRadarItem[] {
  const items: EmpresasRadarItem[] = [];
  if (kapsoFreeCount === 0) {
    items.push({
      key: 'reserva',
      tone: 'danger',
      icon: 'whatsapp',
      title: 'Reserva Kapso vazia',
      subtitle: 'Novas empresas não conseguem conectar o WhatsApp.',
      actionLabel: 'Adicionar conta',
      action: 'kapso',
      tenants: [],
    });
  } else if (kapsoFreeCount === 1) {
    items.push({
      key: 'reserva',
      tone: 'warning',
      icon: 'whatsapp',
      title: 'Reserva Kapso com 1 conta',
      subtitle: 'A próxima empresa que conectar o WhatsApp usa a última conta.',
      actionLabel: 'Adicionar conta',
      action: 'kapso',
      tenants: [],
    });
  }
  const groups = new Map<string, PlatformTenant[]>();
  for (const tenant of tenants) {
    const key = tenant.name.trim().toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(tenant);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const hasSuspended = group.some((tenant) => tenant.operationalStatus === 'SUSPENDED');
    items.push({
      key: `dup:${group[0].name}`,
      tone: 'info',
      icon: 'copy',
      title: `${group.length} empresas com o nome ${group[0].name}`,
      subtitle: hasSuspended
        ? 'Uma delas está suspensa e sem proprietário. Pode ser um cadastro repetido.'
        : 'Uma delas está ativa. Confira se é a mesma empresa.',
      actionLabel: 'Comparar',
      action: 'compare',
      tenants: group,
    });
  }
  const toVerify = tenants.filter(
    (tenant) => tenant.whatsappState === 'attention' || tenant.whatsappState === 'disconnected',
  );
  if (toVerify.length > 0)
    items.push({
      key: 'wa',
      tone: 'danger',
      icon: 'whatsapp',
      title: `${toVerify.length} ${toVerify.length > 1 ? 'números' : 'número'} de WhatsApp a verificar`,
      subtitle: toVerify.map((tenant) => tenant.name).join(', '),
      actionLabel: 'Verificar agora',
      action: 'verify',
      tenants: toVerify,
    });
  const noOwner = tenants.filter((tenant) => !tenant.owner);
  if (noOwner.length > 0)
    items.push({
      key: 'dono',
      tone: 'warning',
      icon: 'user',
      title: `${noOwner.length} ${noOwner.length > 1 ? 'empresas' : 'empresa'} sem proprietário ativo`,
      subtitle: 'Ninguém consegue entrar no painel para cuidar dela.',
      actionLabel: 'Ver',
      action: 'details',
      tenants: noOwner,
    });
  const noInfo = tenants.filter(
    (tenant) => !tenant.activePlaybookVersion && tenant.operationalStatus === 'ACTIVE',
  );
  if (noInfo.length > 0)
    items.push({
      key: 'info',
      tone: 'warning',
      icon: 'file',
      title: `${noInfo.length} ${noInfo.length > 1 ? 'empresas ativas' : 'empresa ativa'} sem informações publicadas`,
      subtitle: noInfo.map((tenant) => tenant.name).join(', '),
      actionLabel: 'Filtrar',
      action: 'filter',
      tenants: noInfo,
    });
  const billingLate = tenants.filter(
    (tenant) => tenant.billing.state === 'pending' || tenant.billing.state === 'paused',
  );
  if (billingLate.length > 0)
    items.push({
      key: 'cobranca',
      tone: billingLate.some((tenant) => tenant.billing.state === 'paused') ? 'danger' : 'warning',
      icon: 'clock',
      title: `${billingLate.length} ${billingLate.length > 1 ? 'empresas' : 'empresa'} com pagamento em atraso`,
      subtitle: billingLate
        .map((tenant) => `${tenant.name} · ${billingStateView(tenant.billing).label}`)
        .join(', '),
      actionLabel: 'Filtrar',
      action: 'filter',
      tenants: billingLate,
    });
  return items.filter((item) => !dismissedKeys.includes(item.key));
}

/* ---------- chamadas reais da administração (mesmos caminhos do legado) ---------- */

async function mutatingRequest(
  path: string,
  init: RequestInit,
  failedMessage: string,
  networkMessage: string,
): Promise<Response> {
  let response: Response;
  try {
    response = await apiFetch(path, init);
  } catch {
    throw new Error(networkMessage);
  }
  if (!response.ok) throw new Error(failedMessage);
  return response;
}

/** GET /api/platform/tenants: todas as empresas da plataforma. */
export async function fetchPlatformTenants(): Promise<PlatformTenant[]> {
  let response: Response;
  try {
    response = await apiFetch('/api/platform/tenants');
  } catch {
    throw new Error('Não foi possível carregar as empresas.');
  }
  if (!response.ok) throw new Error('Não foi possível carregar as empresas.');
  return (await response.json()) as PlatformTenant[];
}

/** POST /api/platform/tenants/:id/suspend. */
export async function suspendPlatformTenant(tenantId: string): Promise<void> {
  await mutatingRequest(
    `/api/platform/tenants/${tenantId}/suspend`,
    { method: 'POST' },
    'Não foi possível suspender a empresa.',
    'Não foi possível suspender a empresa. Verifique sua conexão.',
  );
}

/** POST /api/platform/tenants/:id/reactivate. */
export async function reactivatePlatformTenant(tenantId: string): Promise<void> {
  await mutatingRequest(
    `/api/platform/tenants/${tenantId}/reactivate`,
    { method: 'POST' },
    'Não foi possível reativar a empresa.',
    'Não foi possível reativar a empresa. Verifique sua conexão.',
  );
}

/** POST /api/platform/tenants/:id/billing-exemption com `{ exempt }`. */
export async function setPlatformTenantBillingExemption(
  tenantId: string,
  exempt: boolean,
): Promise<void> {
  await mutatingRequest(
    `/api/platform/tenants/${tenantId}/billing-exemption`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ exempt }),
    },
    exempt
      ? 'Não foi possível isentar a empresa de cobrança.'
      : 'Não foi possível remover a isenção de cobrança.',
    exempt
      ? 'Não foi possível isentar a empresa de cobrança. Verifique sua conexão.'
      : 'Não foi possível remover a isenção de cobrança. Verifique sua conexão.',
  );
}

/** POST /api/platform/invitations/:id/resend; devolve a entrega (e-mail ou link manual). */
export async function resendPlatformInvitation(
  invitationId: string,
): Promise<PlatformInvitationDelivery> {
  const response = await mutatingRequest(
    `/api/platform/invitations/${invitationId}/resend`,
    { method: 'POST' },
    'Não foi possível renovar o convite.',
    'Não foi possível renovar o convite. Verifique sua conexão e tente novamente.',
  );
  const renewed = (await response.json().catch(() => null)) as {
    delivery?: PlatformInvitationDelivery;
  } | null;
  return renewed?.delivery ?? { mode: 'email' };
}

/** DELETE /api/platform/invitations/:id. */
export async function revokePlatformInvitation(invitationId: string): Promise<void> {
  await mutatingRequest(
    `/api/platform/invitations/${invitationId}`,
    { method: 'DELETE' },
    'Não foi possível revogar o convite.',
    'Não foi possível revogar o convite. Verifique sua conexão e tente novamente.',
  );
}

/* ---------- ícones do desenho (traços 1.8, como no painel) ---------- */

export type EmpresasIconName =
  | 'search'
  | 'plus'
  | 'arrowR'
  | 'moreV'
  | 'copy'
  | 'eye'
  | 'money'
  | 'power'
  | 'x'
  | 'whatsapp'
  | 'user'
  | 'file'
  | 'clock'
  | 'alert'
  | 'refresh'
  | 'trash';

const empresasIcons: Record<EmpresasIconName, ReactNode> = {
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrowR: <path d="M5 12h14M12 5l7 7-7 7" />,
  moreV: (
    <>
      <circle cx="12" cy="5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0 2 2v3" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  money: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  power: <path d="M12 3v8M6.5 7a8 8 0 1 0 11 0" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  whatsapp: (
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM9 9.2c0 3.2 2.6 5.8 5.8 5.8l1-1.6-2-1-1 1a3.6 3.6 0 0 1-2.2-2.2l1-1-1-2Z" />
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  file: <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z M14 3v6h6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  alert: <path d="M12 3 2 21h20Z M12 10v5M12 18h.01" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7" />,
  trash: <path d="M4 7h16 M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
};

function EmpresasIcon({ name }: { name: EmpresasIconName }) {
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
      {empresasIcons[name]}
    </svg>
  );
}

/* ---------- menu ⋮ da linha ---------- */

export type EmpresaRowMenuKey =
  'details' | 'exemption' | 'copy-id' | 'status' | 'resend-invite' | 'revoke-invite';

export type EmpresaRowMenuItem = {
  key: EmpresaRowMenuKey;
  label: string;
  icon: EmpresasIconName;
  tone?: 'danger';
};

/** Itens do menu da linha; convite pendente ganha renovar/revogar (nada do legado se perde). */
export function rowMenuItems(tenant: PlatformTenant): EmpresaRowMenuItem[] {
  const suspended = tenant.operationalStatus === 'SUSPENDED';
  const items: EmpresaRowMenuItem[] = [
    { key: 'details', label: 'Ver detalhes', icon: 'eye' },
    {
      key: 'exemption',
      label: billingExemptionView(tenant.billingExempt).action,
      icon: 'money',
    },
    { key: 'copy-id', label: 'Copiar ID', icon: 'copy' },
  ];
  if (tenant.pendingOwnerInvite) {
    items.push(
      { key: 'resend-invite', label: 'Renovar convite', icon: 'refresh' },
      { key: 'revoke-invite', label: 'Revogar convite', icon: 'trash', tone: 'danger' },
    );
  }
  items.push({
    key: 'status',
    label: suspended ? 'Reativar empresa' : 'Suspender empresa',
    icon: 'power',
    ...(suspended ? {} : { tone: 'danger' as const }),
  });
  return items;
}

/** Popover do menu da linha; componente sem estado, o clique volta como chave. */
export function EmpresaRowMenu({
  tenant,
  onSelect,
  style,
}: {
  tenant: PlatformTenant;
  onSelect: (key: EmpresaRowMenuKey) => void;
  style?: CSSProperties;
}) {
  return (
    <div
      className="pa-popover"
      role="menu"
      aria-label={`Ações para ${tenant.name}`}
      data-row-menu={tenant.id}
      style={style}
    >
      {rowMenuItems(tenant).map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          className="pa-popover-item"
          data-tone={item.tone}
          onClick={() => onSelect(item.key)}
        >
          <EmpresasIcon name={item.icon} />
          {item.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- conteúdo (sem hooks: quem busca e guarda o estado é a página abaixo) ---------- */

export type EmpresasPageStatus = 'loading' | 'ready' | 'error';

export type EmpresasContentProps = {
  tenants: readonly PlatformTenant[];
  status: EmpresasPageStatus;
  errorMessage?: string;
  filter: EmpresasFilter;
  query: string;
  sort: EmpresasSort;
  /** Contas livres da reserva Kapso, para o aviso do radar; sem o número, o aviso some. */
  kapsoFreeCount?: number | null;
  manualInviteUrl?: string;
  supportBusyTenantId?: string | null;
  openMenu?: { tenant: PlatformTenant; top: number; left: number } | null;
  dismissedRadarKeys?: readonly string[];
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: EmpresasFilter) => void;
  onSortChange: (sort: EmpresasSort) => void;
  onClearFilters: () => void;
  onCreate: () => void;
  onRetry: () => void;
  onOpenDetails: (tenant: PlatformTenant) => void;
  onEnterSupport: (tenant: PlatformTenant) => void;
  onToggleMenu: (
    tenant: PlatformTenant,
    rect: { top: number; bottom: number; left: number; right: number },
  ) => void;
  onMenuSelect: (tenant: PlatformTenant, key: EmpresaRowMenuKey) => void;
  onDismissRadar: (key: string) => void;
  onRadarAction: (item: EmpresasRadarItem) => void;
  onCopyInviteLink: () => void;
};

function SearchIllustration() {
  return (
    <svg className="pa-illus" viewBox="0 0 140 96" aria-hidden="true">
      <g transform="translate(30 14) scale(1.05)">
        <path
          d="M10 8h44c12 0 19 7 19 18s-7 18-19 18H10V8Z"
          fill="#efeafb"
          stroke="#6e58a8"
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path
          d="M10 44v14l14-14"
          fill="#efeafb"
          stroke="#6e58a8"
          strokeWidth="4"
          strokeLinejoin="round"
        />
      </g>
      <circle cx="58" cy="34" r="9" fill="none" stroke="#6e58a8" strokeWidth="4" />
      <path d="m65 41 8 8" stroke="#6e58a8" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function EmpresasContent(props: EmpresasContentProps) {
  const {
    tenants,
    status,
    filter,
    query,
    sort,
    kapsoFreeCount,
    manualInviteUrl,
    supportBusyTenantId,
    openMenu,
    dismissedRadarKeys,
  } = props;
  const counts = tenantFilterCounts(tenants);
  const radar = buildRadarItems(tenants, dismissedRadarKeys ?? [], kapsoFreeCount);
  const rows = visibleTenants(tenants, filter, query, sort);

  function renderRow(tenant: PlatformTenant, index: number) {
    const suspended = tenant.operationalStatus === 'SUSPENDED';
    const wa = whatsappStateView(tenant.whatsappState);
    const ownerName = tenant.owner?.displayName ?? tenant.owner?.email ?? null;
    const duplicate = sameNameTenants(tenant, tenants).length > 1;
    const hasAttention = tenantProblems(tenant, tenants).some((problem) => problem.tone !== 'info');
    const dotColor = suspended ? '#b34444' : hasAttention ? '#e3a744' : '#1f9d7a';
    const billing = billingStateView(tenant.billing);
    return (
      <div
        key={tenant.id}
        className="pa-trow"
        role="row"
        data-id={tenant.id}
        data-status={suspended ? 'suspensa' : 'ativa'}
        tabIndex={0}
        style={{ animationDelay: `${index * 50}ms` }}
        aria-label={`${tenant.name}, ${suspended ? 'suspensa' : 'ativa'}. Abrir detalhes`}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button, a')) return;
          props.onOpenDetails(tenant);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          props.onOpenDetails(tenant);
        }}
      >
        <div className="pa-co">
          <span
            className="pa-co-av"
            style={
              {
                '--c': tenantAvatarColor(tenant.id),
                '--st': dotColor,
              } as CSSProperties
            }
            aria-hidden="true"
          >
            {platformInitials(tenant.name)}
          </span>
          <div className="pa-co-copy">
            <span className="pa-co-name">
              {tenant.name}
              <span className="ui-badge" data-tone={suspended ? 'danger' : 'success'}>
                {suspended ? 'Suspensa' : 'Ativa'}
              </span>
              {tenant.billingExempt ? (
                <span className="ui-badge" data-tone="brand">
                  Isenta
                </span>
              ) : null}
              {duplicate ? (
                <span className="pa-dup">
                  <EmpresasIcon name="copy" />
                  Nome repetido
                </span>
              ) : null}
            </span>
            <span className="pa-co-id">{tenant.slug}</span>
          </div>
        </div>
        <div className={`pa-cell${ownerName ? '' : ' pa-cell-muted'}`}>
          {ownerName ?? 'Sem proprietário ativo'}
          {!ownerName && tenant.pendingOwnerInvite ? (
            <small>Convite pendente · {tenant.pendingOwnerInvite.email}</small>
          ) : null}
        </div>
        <div className="pa-cell">
          <span className="pa-wst" data-s={wa.marker}>
            <i />
            {wa.label}
          </span>
          {wa.marker === 'verificar' ? <small>Número cadastrado</small> : null}
        </div>
        {tenant.activePlaybookVersion ? (
          <div className="pa-cell">
            <span>Publicado</span>
            <small>{tenant.activePlaybookVersion}</small>
          </div>
        ) : (
          <div className="pa-cell pa-cell-muted">Não publicado</div>
        )}
        <div className="pa-cell">
          <span className="ui-badge" data-tone={billing.tone}>
            {billing.label}
          </span>
        </div>
        <div className="pa-meta-m">
          <span>{ownerName ?? 'Sem proprietário'}</span>
          <span className="pa-wst" data-s={wa.marker}>
            <i />
            {wa.label}
          </span>
          <span>{billing.label}</span>
        </div>
        <div className="pa-row-acts">
          <button
            type="button"
            className="ui-button pa-acc"
            data-variant={suspended ? 'soft' : 'primary'}
            data-size="sm"
            disabled={supportBusyTenantId != null}
            aria-label={`Acessar painel ${tenant.name}`}
            onClick={(event) => {
              event.stopPropagation();
              props.onEnterSupport(tenant);
            }}
          >
            {supportBusyTenantId === tenant.id ? (
              'Abrindo…'
            ) : (
              <>
                <EmpresasIcon name="arrowR" />
                <span>Acessar painel</span>
              </>
            )}
          </button>
          <button
            type="button"
            className="pa-icon-button"
            aria-haspopup="menu"
            aria-expanded={openMenu?.tenant.id === tenant.id}
            aria-label={`Mais ações para ${tenant.name}`}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleMenu(tenant, event.currentTarget.getBoundingClientRect());
            }}
          >
            <EmpresasIcon name="moreV" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pa-page">
      <div className="pa-page-head pa-head-pull pa-head-pull-tall">
        <div
          className="pa-page-actions pa-empresas-tools"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            justifyContent: 'flex-end',
            width: 'min(280px, 100%)',
            marginLeft: 'auto',
          }}
        >
          <label className="pa-search" style={{ width: '100%' }}>
            <span className="pa-sr-only">Buscar empresa</span>
            <EmpresasIcon name="search" />
            <input
              className="ui-input"
              type="search"
              placeholder="Empresa, proprietário ou ID"
              value={query}
              onChange={(event) => props.onQueryChange(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="ui-button"
            data-variant="primary"
            onClick={() => props.onCreate()}
          >
            <EmpresasIcon name="plus" />
            Criar empresa
          </button>
        </div>
      </div>

      {manualInviteUrl ? (
        <div className="pa-invite" style={{ marginBottom: 20 }}>
          <span>Link do convite</span>
          <code>{manualInviteUrl}</code>
          <button
            type="button"
            className="ui-button"
            data-variant="soft"
            data-size="sm"
            onClick={() => props.onCopyInviteLink()}
          >
            Copiar link
          </button>
        </div>
      ) : null}

      {status === 'loading' ? (
        <div className="pa-state-card" data-flat>
          <span className="pa-spinner" aria-hidden="true" />
          <h2 className="pa-state-title">Carregando empresas…</h2>
        </div>
      ) : status === 'error' ? (
        <div className="pa-state-card" data-tone="error">
          <span className="pa-state-icon" aria-hidden="true">
            <EmpresasIcon name="alert" />
          </span>
          <h2 className="pa-state-title">
            {props.errorMessage || 'Não foi possível carregar as empresas.'}
          </h2>
          <p className="pa-state-description">Verifique sua conexão e tente de novo.</p>
          <div className="pa-state-actions">
            <button
              type="button"
              className="ui-button"
              data-variant="primary"
              onClick={() => props.onRetry()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="pa-health" role="group" aria-label="Resumo das empresas">
            {EMPRESAS_HEALTH.map((health) => (
              <button
                key={health.key}
                type="button"
                className="pa-hm"
                aria-pressed={filter === health.key}
                style={{ '--dot': health.dot } as CSSProperties}
                onClick={() => props.onFilterChange(health.key)}
              >
                <span>
                  <i />
                  {health.label}
                </span>
                <strong>{counts[health.key]}</strong>
                <small>{health.sub}</small>
              </button>
            ))}
          </div>

          {radar.length > 0 ? (
            <section className="pa-radar" aria-labelledby="pa-radar-t">
              <div className="pa-radar-head">
                <span className="pa-radar-pulse" aria-hidden="true" />
                <h2 id="pa-radar-t">Precisa de você</h2>
                <p>Encontrado olhando as {tenants.length} empresas</p>
              </div>
              <div className="pa-issues">
                {radar.map((item, index) => (
                  <div
                    key={item.key}
                    className="pa-issue"
                    data-tone={item.tone}
                    style={{ animationDelay: `${index * 60}ms` }}
                  >
                    <span className="pa-issue-icon" aria-hidden="true">
                      <EmpresasIcon name={item.icon} />
                    </span>
                    <div className="pa-issue-copy">
                      <strong>{item.title}</strong>
                      <span>{item.subtitle}</span>
                    </div>
                    <button
                      type="button"
                      className="ui-button"
                      data-variant="soft"
                      data-size="sm"
                      onClick={() => props.onRadarAction(item)}
                    >
                      {item.actionLabel}
                    </button>
                    <button
                      type="button"
                      className="pa-icon-button"
                      aria-label="Dispensar aviso"
                      onClick={() => props.onDismissRadar(item.key)}
                    >
                      <EmpresasIcon name="x" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <div className="pa-tools">
            <div className="pa-chips" role="group" aria-label="Filtrar">
              {EMPRESAS_FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="pa-chip"
                  aria-pressed={filter === item.key}
                  onClick={() => props.onFilterChange(item.key)}
                >
                  {item.label} <span className="pa-n">{counts[item.key]}</span>
                </button>
              ))}
            </div>
            <label className="pa-sr-only" htmlFor="pa-empresas-sort">
              Ordenar
            </label>
            <select
              className="ui-select"
              id="pa-empresas-sort"
              value={sort}
              onChange={(event) => props.onSortChange(event.target.value as EmpresasSort)}
            >
              <option value="atencao">Mais urgentes primeiro</option>
              <option value="nome">Nome (A a Z)</option>
              <option value="recentes">Mais recentes</option>
            </select>
          </div>

          <div className="pa-table" role="table" aria-label="Empresas">
            <div className="pa-thead" role="row">
              <span>Empresa</span>
              <span>Proprietário</span>
              <span>WhatsApp</span>
              <span>Informações</span>
              <span>Cobrança</span>
              <span />
            </div>
            {tenants.length === 0 ? (
              <div className="pa-empty-row">
                <strong>Nenhuma empresa cadastrada.</strong>
                <span>Crie a primeira empresa para começar.</span>
                <button
                  type="button"
                  className="ui-button"
                  data-variant="soft"
                  data-size="sm"
                  onClick={() => props.onCreate()}
                >
                  Criar empresa
                </button>
              </div>
            ) : rows.length === 0 ? (
              <div className="pa-empty-row">
                <SearchIllustration />
                <strong>Nenhuma empresa com esse filtro</strong>
                <span>
                  {query.trim() ? `Nada encontrado para “${query.trim()}”.` : 'Tente outro filtro.'}
                </span>
                <button
                  type="button"
                  className="ui-button"
                  data-variant="soft"
                  data-size="sm"
                  onClick={() => props.onClearFilters()}
                >
                  Limpar filtros
                </button>
              </div>
            ) : (
              rows.map(renderRow)
            )}
          </div>
        </>
      )}

      {openMenu ? (
        <EmpresaRowMenu
          tenant={openMenu.tenant}
          style={{ position: 'fixed', top: openMenu.top, left: openMenu.left, zIndex: 90 }}
          onSelect={(key) => props.onMenuSelect(openMenu.tenant, key)}
        />
      ) : null}
    </div>
  );
}

/* ---------- página: busca, guarda estado e liga as ações reais ---------- */

export type EmpresasPageProps = {
  onEnterSupport: (tenantId: string) => Promise<void>;
  onOpenDetails?: (tenant: PlatformTenant) => void;
  onOpenCompare?: (tenants: PlatformTenant[]) => void;
  onOpenCreate?: () => void;
  onRequestSuspend?: (tenant: PlatformTenant) => void;
  onRequestExemption?: (tenant: PlatformTenant) => void;
  onBadgeChange?: (count: number) => void;
  /** Navegação por estado do esqueleto: o radar manda para Falhas e para Contas Kapso. */
  onNavigate?: (page: PlatformPageKey) => void;
  /** Contas livres da reserva Kapso, para o aviso do radar. */
  kapsoFreeCount?: number | null;
  reloadKey?: number;
};

type EmpresasToast = {
  message: string;
  tone?: 'success' | 'danger' | 'info';
  actionLabel?: string;
  onAction?: () => void;
};

export function EmpresasPage({
  onEnterSupport,
  onOpenDetails,
  onOpenCompare,
  onOpenCreate,
  onRequestSuspend,
  onRequestExemption,
  onBadgeChange,
  onNavigate,
  kapsoFreeCount,
  reloadKey,
}: EmpresasPageProps) {
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [status, setStatus] = useState<EmpresasPageStatus>('loading');
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<EmpresasFilter>('todas');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<EmpresasSort>('atencao');
  const [supportBusyTenantId, setSupportBusyTenantId] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<EmpresasContentProps['openMenu']>(null);
  const [dismissedRadarKeys, setDismissedRadarKeys] = useState<string[]>([]);
  const [manualInviteUrl, setManualInviteUrl] = useState('');
  const [toast, setToast] = useState<EmpresasToast | null>(null);
  const readyRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (
      message: string,
      tone: EmpresasToast['tone'] = 'info',
      actionLabel?: string,
      onAction?: () => void,
    ) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ message, tone, actionLabel, onAction });
      toastTimerRef.current = setTimeout(() => setToast(null), 4200);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadTenants = useCallback(async () => {
    if (!readyRef.current) setStatus('loading');
    try {
      const data = await fetchPlatformTenants();
      readyRef.current = true;
      setTenants(data);
      setStatus('ready');
      setLoadError('');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível carregar as empresas.';
      if (readyRef.current) {
        showToast(message, 'danger');
      } else {
        setLoadError(message);
        setStatus('error');
      }
    }
  }, [showToast]);

  useEffect(() => {
    void loadTenants();
  }, [loadTenants, reloadKey]);

  useEffect(() => {
    onBadgeChange?.(sidebarAttentionCount(tenants));
  }, [tenants, onBadgeChange]);

  useEffect(() => {
    if (!openMenu) return;
    document.querySelector<HTMLElement>('[data-row-menu] button')?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenu(null);
    };
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('[data-row-menu]') && !target.closest('[aria-haspopup="menu"]'))
        setOpenMenu(null);
    };
    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener('mousedown', closeOnOutsideClick);
    };
  }, [openMenu]);

  async function copyToClipboard(text: string): Promise<void> {
    // Sem clipboard disponível, o texto continua visível na tela.
    await copyTextToClipboard(text);
  }

  async function enterSupport(tenant: PlatformTenant) {
    if (supportBusyTenantId !== null) return;
    setSupportBusyTenantId(tenant.id);
    try {
      await onEnterSupport(tenant.id);
    } catch {
      showToast('Não foi possível acessar o painel desta empresa. Tente novamente.', 'danger');
    } finally {
      setSupportBusyTenantId(null);
    }
  }

  async function applyOperationalStatus(tenant: PlatformTenant, suspend: boolean) {
    try {
      if (suspend) await suspendPlatformTenant(tenant.id);
      else await reactivatePlatformTenant(tenant.id);
      await loadTenants();
      if (suspend) {
        showToast(
          `${tenant.name} foi suspensa.`,
          'info',
          'Desfazer',
          () => void applyOperationalStatus(tenant, false),
        );
      } else {
        showToast(`${tenant.name} foi reativada.`, 'success');
      }
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Não foi possível salvar a empresa.',
        'danger',
      );
    }
  }

  async function applyExemption(tenant: PlatformTenant, exempt: boolean, withUndo: boolean) {
    try {
      await setPlatformTenantBillingExemption(tenant.id, exempt);
      await loadTenants();
      showToast(
        exempt
          ? `${tenant.name} está isenta de cobrança.`
          : `${tenant.name} não está mais isenta de cobrança.`,
        'success',
        withUndo ? 'Desfazer' : undefined,
        withUndo ? () => void applyExemption(tenant, !exempt, false) : undefined,
      );
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Não foi possível salvar a cobrança.',
        'danger',
      );
    }
  }

  async function resendInvite(tenant: PlatformTenant) {
    if (!tenant.pendingOwnerInvite) return;
    try {
      const delivery = await resendPlatformInvitation(tenant.pendingOwnerInvite.id);
      if (delivery.mode === 'manual') {
        setManualInviteUrl(delivery.url);
        showToast('Novo link gerado. O link anterior não é mais válido.');
      } else {
        setManualInviteUrl('');
        showToast('Convite reenviado.', 'success');
      }
      await loadTenants();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Não foi possível renovar o convite.',
        'danger',
      );
    }
  }

  async function revokeInvite(tenant: PlatformTenant) {
    if (!tenant.pendingOwnerInvite) return;
    try {
      await revokePlatformInvitation(tenant.pendingOwnerInvite.id);
      setManualInviteUrl('');
      showToast('Convite revogado.', 'success');
      await loadTenants();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Não foi possível revogar o convite.',
        'danger',
      );
    }
  }

  function handleMenuSelect(tenant: PlatformTenant, key: EmpresaRowMenuKey) {
    setOpenMenu(null);
    if (key === 'details') onOpenDetails?.(tenant);
    else if (key === 'copy-id') void copyTenantIdToClipboard(tenant.id, showToast);
    else if (key === 'resend-invite') void resendInvite(tenant);
    else if (key === 'revoke-invite') void revokeInvite(tenant);
    else if (key === 'exemption') {
      if (onRequestExemption) onRequestExemption(tenant);
      else void applyExemption(tenant, billingExemptionView(tenant.billingExempt).nextExempt, true);
    } else if (tenant.operationalStatus === 'SUSPENDED') {
      void applyOperationalStatus(tenant, false);
    } else if (onRequestSuspend) {
      onRequestSuspend(tenant);
    } else {
      void applyOperationalStatus(tenant, true);
    }
  }

  function handleToggleMenu(
    tenant: PlatformTenant,
    rect: { top: number; bottom: number; left: number; right: number },
  ) {
    if (openMenu?.tenant.id === tenant.id) {
      setOpenMenu(null);
      return;
    }
    const height = rowMenuItems(tenant).length * 40 + 12;
    const width = 240;
    const viewportWidth = typeof window === 'undefined' ? rect.right : window.innerWidth;
    const viewportHeight =
      typeof window === 'undefined' ? rect.bottom + height : window.innerHeight;
    const left = Math.max(8, Math.min(rect.right - width, viewportWidth - width - 8));
    let top = rect.bottom + 6;
    if (top + height > viewportHeight - 8) top = rect.top - height - 6;
    setOpenMenu({ tenant, top: Math.max(8, top), left });
  }

  function handleRadarAction(item: EmpresasRadarItem) {
    if (item.action === 'compare') onOpenCompare?.(item.tenants);
    else if (item.action === 'details') onOpenDetails?.(item.tenants[0]);
    else if (item.action === 'verify') {
      // "Verificar agora" abre a página de falhas; sem navegação do pai, filtra a atenção.
      if (onNavigate) onNavigate('falhas');
      else setFilter('atencao');
    } else if (item.action === 'kapso') onNavigate?.('kapso');
    else setFilter('atencao');
  }

  function handleDismissRadar(key: string) {
    setDismissedRadarKeys((current) => [...current, key]);
    showToast('Aviso dispensado.', 'info', 'Desfazer', () =>
      setDismissedRadarKeys((current) => current.filter((dismissed) => dismissed !== key)),
    );
  }

  return (
    <>
      <EmpresasContent
        tenants={tenants}
        status={status}
        errorMessage={loadError}
        filter={filter}
        query={query}
        sort={sort}
        kapsoFreeCount={kapsoFreeCount}
        manualInviteUrl={manualInviteUrl}
        supportBusyTenantId={supportBusyTenantId}
        openMenu={openMenu}
        dismissedRadarKeys={dismissedRadarKeys}
        onQueryChange={setQuery}
        onFilterChange={setFilter}
        onSortChange={setSort}
        onClearFilters={() => {
          setFilter('todas');
          setQuery('');
        }}
        onCreate={() => onOpenCreate?.()}
        onRetry={() => void loadTenants()}
        onOpenDetails={(tenant) => onOpenDetails?.(tenant)}
        onEnterSupport={(tenant) => void enterSupport(tenant)}
        onToggleMenu={handleToggleMenu}
        onMenuSelect={handleMenuSelect}
        onDismissRadar={handleDismissRadar}
        onRadarAction={handleRadarAction}
        onCopyInviteLink={() => void copyToClipboard(manualInviteUrl)}
      />
      {toast ? (
        <div className="pa-toast-region">
          <div className="pa-toast" data-tone={toast.tone} role="status">
            <span>{toast.message}</span>
            {toast.actionLabel && toast.onAction ? (
              <button
                type="button"
                onClick={() => {
                  toast.onAction?.();
                  setToast(null);
                }}
              >
                {toast.actionLabel}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
