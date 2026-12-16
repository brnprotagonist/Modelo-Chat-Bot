const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
const supportKey = 'pulso-support-tenant';
export const sessionExpiredEvent = 'pulso:session-expired';

let sessionGeneration = 0;

export function getSessionGeneration() {
  return sessionGeneration;
}

export function advanceSessionGeneration() {
  sessionGeneration += 1;
  return sessionGeneration;
}

type ApiRequestContext = {
  supportTenantId?: string | null;
};

function getSupportTenantId() {
  return window.sessionStorage.getItem(supportKey);
}

export function setSupportTenantId(value: string | null) {
  if (value) window.sessionStorage.setItem(supportKey, value);
  else window.sessionStorage.removeItem(supportKey);
}

function carriesTenantContext(path: string) {
  return (
    path.startsWith('/api/') &&
    !path.startsWith('/api/auth/') &&
    !path.startsWith('/api/platform/') &&
    !path.startsWith('/api/invitations/')
  );
}

function requiresAuthenticatedSession(path: string) {
  return (
    path.startsWith('/api/') &&
    !path.startsWith('/api/auth/') &&
    !path.startsWith('/api/invitations/')
  );
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  context: ApiRequestContext = {},
) {
  const requestGeneration = getSessionGeneration();
  const headers = new Headers(init.headers);
  const supportTenantId =
    context.supportTenantId === undefined ? getSupportTenantId() : context.supportTenantId;
  if (supportTenantId && carriesTenantContext(path)) {
    headers.set('x-pulso-support-tenant', supportTenantId);
  } else if (context.supportTenantId === null) {
    headers.delete('x-pulso-support-tenant');
  }
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: init.cache ?? 'no-store',
  });
  if (response.status === 401 && requiresAuthenticatedSession(path)) {
    window.dispatchEvent(
      new CustomEvent(sessionExpiredEvent, { detail: { generation: requestGeneration } }),
    );
  }
  return response;
}

export type SetupStep = 'explain' | 'test' | 'subscribe_connect' | 'enable_ai' | 'done';

export type SetupProgress = {
  selfService: boolean;
  step: SetupStep;
  facts: {
    assistantPublished: boolean;
    simulatorTested: boolean;
    subscriptionActive: boolean;
    subscriptionAllowsAi: boolean;
    whatsappConnected: boolean;
    aiEnabled: boolean;
  };
};

export async function readApiError(response: Response): Promise<string | null> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === 'string' ? body.error : null;
}

export async function loadSetupProgress(): Promise<SetupProgress | null> {
  const response = await apiFetch('/api/setup-assistant');
  if (!response.ok) return null;
  return (await response.json()) as SetupProgress;
}

export type ConnectionStart =
  | { status: 'redirect'; url: string }
  | { status: 'reserve_empty' | 'subscription_required' | 'failed' };

export async function startWhatsAppConnection(): Promise<ConnectionStart> {
  const response = await apiFetch('/api/onboarding/whatsapp/connection', { method: 'POST' });
  if (response.ok) {
    const body = (await response.json()) as { url?: unknown };
    return typeof body.url === 'string'
      ? { status: 'redirect', url: body.url }
      : { status: 'failed' };
  }
  const error = await readApiError(response);
  if (error === 'reserve_empty' || error === 'subscription_required') return { status: error };
  return { status: 'failed' };
}

export type WhatsAppConnectionFailureReason =
  'portfolio_limit' | 'number_registered' | 'restricted_account';

export type WhatsAppConnectionFailure = {
  reason: WhatsAppConnectionFailureReason | null;
  supportUrl: string | null;
};

/**
 * Registra a volta com falha. O servidor sanitiza, deduplica e decide o motivo;
 * a tela só recebe o que mostrar. Falha de rede devolve `null`: a explicação
 * continua útil, sem destaque e sem o botão de suporte.
 */
export async function recordWhatsAppConnectionFailure(
  params: Record<string, string>,
): Promise<WhatsAppConnectionFailure | null> {
  const response = await apiFetch('/api/onboarding/whatsapp/connection-failures', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ params }),
  }).catch(() => null);
  if (!response?.ok) return null;
  const body = (await response.json().catch(() => null)) as {
    reason?: unknown;
    supportUrl?: unknown;
  } | null;
  const reasons: WhatsAppConnectionFailureReason[] = [
    'portfolio_limit',
    'number_registered',
    'restricted_account',
  ];
  return {
    reason: reasons.find((reason) => reason === body?.reason) ?? null,
    supportUrl: typeof body?.supportUrl === 'string' ? body.supportUrl : null,
  };
}

export async function fetchProtectedMedia(path: string, signal?: AbortSignal) {
  const response = await apiFetch(path, signal ? { signal } : {});
  if (!response.ok) throw new Error('media_fetch_failed');
  return response.blob();
}

export type BusinessHoursDay = {
  weekday: number;
  open: boolean;
  opensAt: string;
  closesAt: string;
};

export type WhatsAppConnectionState = 'connected' | 'attention' | 'disconnected' | 'never';

/** Motivo da queda em português claro, com o passo para resolver. */
export type WhatsAppConnectionReason = { code: string; title: string; step: string };

/** Estado real do canal, com a hora da última checagem. */
export type WhatsAppConnectionView = {
  state: WhatsAppConnectionState;
  checkedAt: string | null;
  reason: WhatsAppConnectionReason | null;
};

export const whatsappConnectionStates: WhatsAppConnectionState[] = [
  'connected',
  'attention',
  'disconnected',
  'never',
];

export function isWhatsAppConnectionState(value: unknown): value is WhatsAppConnectionState {
  return whatsappConnectionStates.includes(value as WhatsAppConnectionState);
}

/** O perfil mantém `status`/`number` e ganha os campos do estado real. */
export type CompanyWhatsApp = {
  status: 'connected' | 'disconnected' | 'not_connected';
  number: string | null;
} & Partial<Pick<WhatsAppConnectionView, 'state' | 'checkedAt' | 'reason'>>;

export type CompanyProfile = {
  name: string;
  address: string;
  phone: string;
  businessHours: BusinessHoursDay[];
  canEdit: boolean;
  whatsapp: CompanyWhatsApp;
};

export async function loadCompanyProfile(signal?: AbortSignal) {
  const response = await apiFetch('/api/company-profile', signal ? { signal } : {});
  if (!response.ok) throw new Error('company_profile_failed');
  return (await response.json()) as CompanyProfile;
}

export async function saveCompanyProfile(
  profile: Pick<CompanyProfile, 'name' | 'address' | 'phone' | 'businessHours'>,
) {
  const response = await apiFetch('/api/company-profile', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!response.ok) throw new Error(response.status === 403 ? 'owner_required' : 'save_failed');
  return (await response.json()) as CompanyProfile;
}

/** Estado da aba Integrações. O token do Google nunca chega ao navegador. */
export type GoogleCalendarIntegration = {
  available: boolean;
  connected: boolean;
  accountEmail: string | null;
  connectedAt: string | null;
};

export type IntegrationsView = { googleCalendar: GoogleCalendarIntegration };

/** `null` quando o ator não administra a empresa: a aba mostra o aviso do dono. */
export async function loadIntegrations(signal?: AbortSignal) {
  const response = await apiFetch('/api/integrations', signal ? { signal } : {});
  if (response.status === 403) return null;
  if (!response.ok) throw new Error('integrations_failed');
  return (await response.json()) as IntegrationsView;
}

export async function startGoogleCalendarConnection(): Promise<
  { url: string } | { error: string }
> {
  const response = await apiFetch('/api/integrations/google-calendar/start', { method: 'POST' });
  const body = (await response.json().catch(() => null)) as {
    url?: unknown;
    error?: unknown;
  } | null;
  if (response.ok && typeof body?.url === 'string') return { url: body.url };
  return {
    error: typeof body?.error === 'string' ? body.error : 'google_calendar_unavailable',
  };
}

export async function disconnectGoogleCalendar(): Promise<'disconnected' | 'already_disconnected'> {
  const response = await apiFetch('/api/integrations/google-calendar/disconnect', {
    method: 'POST',
  });
  if (!response.ok) throw new Error('disconnect_failed');
  const body = (await response.json().catch(() => null)) as { status?: unknown } | null;
  return body?.status === 'already_disconnected' ? 'already_disconnected' : 'disconnected';
}

export type AgendaBreak = { start: string; end: string };

export type AgendaWeeklyHours = {
  /** 0 = domingo, 6 = sábado. Dia ausente significa fechado. */
  weekday: number;
  open: string;
  close: string;
  breaks: AgendaBreak[];
};

export type AgendaService = {
  catalogItemId: string;
  name: string;
  durationMinutes: number;
  capacity: number;
};

export type AgendaSettings = {
  timeZone: 'America/Sao_Paulo';
  pixHoldMinutes: 15 | 30 | 60;
  weeklyHours: AgendaWeeklyHours[];
  services: AgendaService[];
};

export type AgendaCatalogService = { catalogItemId: string; name: string };

export type AgendaSettingsView = {
  settings: AgendaSettings;
  catalogServices: AgendaCatalogService[];
};

/** Falhas da configuração da agenda, com os erros por campo que o backend devolve. */
export class AgendaSettingsError extends Error {
  readonly code: 'validation' | 'google_not_connected' | 'failed';
  readonly fieldErrors: Record<string, string>;

  constructor(code: 'validation' | 'google_not_connected' | 'failed', fieldErrors = {}) {
    super(code);
    this.name = 'AgendaSettingsError';
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

function readFieldErrors(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** `null` quando o Google não está conectado: a aba simplesmente não mostra a agenda. */
export async function loadAgendaSettings(signal?: AbortSignal) {
  const response = await apiFetch(
    '/api/integrations/google-calendar/settings',
    signal ? { signal } : {},
  );
  if (response.status === 409) return null;
  if (!response.ok) throw new AgendaSettingsError('failed');
  return (await response.json()) as AgendaSettingsView;
}

export async function saveAgendaSettings(settings: AgendaSettings): Promise<AgendaSettings> {
  const response = await apiFetch('/api/integrations/google-calendar/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(settings),
  });
  const body = (await response.json().catch(() => null)) as {
    settings?: AgendaSettings;
    fieldErrors?: unknown;
  } | null;
  if (response.ok && body?.settings) return body.settings;
  if (response.status === 400) {
    throw new AgendaSettingsError('validation', readFieldErrors(body?.fieldErrors));
  }
  if (response.status === 409) throw new AgendaSettingsError('google_not_connected');
  throw new AgendaSettingsError('failed');
}

export type AgendaServiceSetting = {
  name: string;
  previousName?: string | null;
  scheduled: boolean;
  durationMinutes?: number | null;
  capacity?: number | null;
};

/** Salva só a linha de um serviço (duração e capacidade), sem tocar no restante da agenda. */
export async function saveAgendaServiceSetting(
  setting: AgendaServiceSetting,
): Promise<AgendaSettings> {
  const response = await apiFetch('/api/integrations/google-calendar/settings/service', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(setting),
  });
  const body = (await response.json().catch(() => null)) as {
    settings?: AgendaSettings;
    fieldErrors?: unknown;
  } | null;
  if (response.ok && body?.settings) return body.settings;
  if (response.status === 400) {
    throw new AgendaSettingsError('validation', readFieldErrors(body?.fieldErrors));
  }
  if (response.status === 409) throw new AgendaSettingsError('google_not_connected');
  throw new AgendaSettingsError('failed');
}

export async function requestWhatsAppConnection(): Promise<{ url: string } | { error: string }> {
  const response = await apiFetch('/api/onboarding/whatsapp/connection', { method: 'POST' });
  const body = (await response.json().catch(() => null)) as {
    url?: string;
    error?: string;
  } | null;
  if (response.ok && body?.url) return { url: body.url };
  return { error: body?.error ?? 'connection_failed' };
}

export type WhatsAppDisconnectStatus = 'disconnected' | 'already_disconnected';

export type WhatsAppDisconnectFailureCode = 'kapso_error' | 'owner_required' | 'failed';

/**
 * Falha ao desconectar o número. O código separa o tropeço do provedor, que
 * pede nova tentativa em minutos, da falta de permissão.
 */
export class WhatsAppDisconnectError extends Error {
  readonly code: WhatsAppDisconnectFailureCode;

  constructor(code: WhatsAppDisconnectFailureCode) {
    super(code);
    this.name = 'WhatsAppDisconnectError';
    this.code = code;
  }
}

/**
 * Desconecta o número do canal e deixa a conta pronta para o número novo. A
 * rota é idempotente: sem número conectado devolve `already_disconnected`.
 */
export async function disconnectWhatsappNumber(): Promise<WhatsAppDisconnectStatus> {
  const response = await apiFetch('/api/onboarding/whatsapp/disconnect', { method: 'POST' });
  if (response.ok) {
    const body = (await response.json().catch(() => null)) as { status?: unknown } | null;
    return body?.status === 'already_disconnected' ? 'already_disconnected' : 'disconnected';
  }
  if (response.status === 502) throw new WhatsAppDisconnectError('kapso_error');
  if (response.status === 403) throw new WhatsAppDisconnectError('owner_required');
  throw new WhatsAppDisconnectError('failed');
}

function readConnectionReason(value: unknown): WhatsAppConnectionReason | null {
  if (!value || typeof value !== 'object') return null;
  const reason = value as Record<string, unknown>;
  if (typeof reason.code !== 'string') return null;
  return {
    code: reason.code,
    title: typeof reason.title === 'string' ? reason.title : '',
    step: typeof reason.step === 'string' ? reason.step : '',
  };
}

/**
 * Sonda o canal ao abrir o painel. O backend respeita o cache de 3 min e nunca
 * devolve 5xx para falha de sonda; a tela trata qualquer erro como "nada mudou".
 */
export type TestPushResult =
  { status: 'sent'; sent: number; devices: number } | { status: 'error'; message: string };

/** Notificação de teste (#516): só os aparelhos de quem chama recebem. */
export async function sendTestPushNotification(): Promise<TestPushResult> {
  const response = await apiFetch('/api/notifications/push/test', { method: 'POST' }).catch(
    () => null,
  );
  const body = (await response?.json().catch(() => null)) as {
    sent?: unknown;
    devices?: unknown;
    message?: unknown;
  } | null;
  if (response?.ok && typeof body?.sent === 'number') {
    return {
      status: 'sent',
      sent: body.sent,
      devices: typeof body.devices === 'number' ? body.devices : body.sent,
    };
  }
  return {
    status: 'error',
    message: typeof body?.message === 'string' ? body.message : 'O envio não saiu. Tente de novo.',
  };
}

export async function checkWhatsappHealth(): Promise<WhatsAppConnectionView | null> {
  try {
    const response = await apiFetch('/api/whatsapp/health-check', { method: 'POST' });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || !isWhatsAppConnectionState(body.state)) return null;
    return {
      state: body.state,
      checkedAt: typeof body.checkedAt === 'string' ? body.checkedAt : null,
      reason: readConnectionReason(body.reason),
    };
  } catch {
    return null;
  }
}
