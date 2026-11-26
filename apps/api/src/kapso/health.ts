import { KapsoApiError, type KapsoPhoneHealth } from './client.js';

export type PhoneHealthStatus = 'connected' | 'attention' | 'disconnected';

export type PhoneHealthReasonCode =
  | 'phone_disconnected'
  | 'messaging_blocked'
  | 'token_invalid'
  | 'unhealthy'
  | 'messaging_limited'
  | 'business_initiated_limited'
  | 'degraded'
  | 'probe_error';

export type PhoneHealthClassification = {
  status: PhoneHealthStatus;
  reasonCode: PhoneHealthReasonCode | null;
};

function checkStatus(health: KapsoPhoneHealth, check: string, key: string): string | null {
  const value = health.checks[check]?.details?.[key];
  return typeof value === 'string' ? value.toUpperCase() : null;
}

/** `overall_status` vem no nível do check; o `details` tem o mesmo valor em `can_send_message`. */
function checkOverallStatus(health: KapsoPhoneHealth, check: string): string | null {
  const value = health.checks[check]?.overallStatus;
  return typeof value === 'string' ? value.toUpperCase() : null;
}

/** Erro de token aparece como `token_validity` inválido ou no texto de erro do Meta. */
function hasInvalidToken(health: KapsoPhoneHealth): boolean {
  const token = health.checks['token_validity'];
  if (token) {
    const status = checkStatus(health, 'token_validity', 'status');
    const valid = token.details?.['valid'];
    if (token.passed === false || valid === false) return true;
    if (status && /INVALID|EXPIRED|ERROR/.test(status)) return true;
  }
  return Object.values(health.checks).some((check) =>
    /invalid oauth|oauthexception|access token[^.]{0,40}(invalid|expired)/i.test(check.error ?? ''),
  );
}

const DISCONNECTED: PhoneHealthStatus = 'disconnected';
const ATTENTION: PhoneHealthStatus = 'attention';
const CONNECTED: PhoneHealthStatus = 'connected';

type HealthEntity = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function uppercase(value: unknown): string | null {
  return typeof value === 'string' ? value.toUpperCase() : null;
}

/** Entidades de `messaging_health.details`: PHONE_NUMBER, WABA, BUSINESS e APP. */
function healthEntities(health: KapsoPhoneHealth): HealthEntity[] {
  const entities = health.checks['messaging_health']?.details?.['entities'];
  return Array.isArray(entities) ? entities.filter(isRecord) : [];
}

function blockerText(blocker: HealthEntity): string {
  return [blocker['error_description'], blocker['possible_solution'], blocker['message']]
    .filter((value): value is string => typeof value === 'string')
    .join(' ');
}

/** Texto que também bloqueia respostas não é limitação só de conversas iniciadas. */
function mentionsBlockedUserInitiated(text: string): boolean {
  const subject = /user[- ]initiated|customer[- ]initiated|repl(y|ies)|respond/i.test(text);
  const blocked = /block|cannot|can'?t|unable|disabled|not be delivered|prevent|restrict/i.test(
    text,
  );
  return subject && blocked;
}

function errorCode(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** Forma de pagamento só trava conversas iniciadas pela empresa. */
function isBusinessInitiatedBlocker(blocker: unknown): boolean {
  if (!isRecord(blocker)) return false;
  if (mentionsBlockedUserInitiated(blockerText(blocker))) return false;
  return (
    uppercase(blocker['type']) === 'META_PAYMENT_ELIGIBILITY' ||
    errorCode(blocker['error_code']) === '141006'
  );
}

/** Billing de conversas iniciadas pela empresa não afeta as respostas. */
function isBusinessInitiatedBillingInfo(info: unknown): boolean {
  if (typeof info !== 'string' || mentionsBlockedUserInitiated(info)) return false;
  return /business[- ]initiated/i.test(info) && /billing|payment|deliver|block|limit/i.test(info);
}

function reasonText(reason: unknown): string {
  if (typeof reason === 'string') return reason;
  if (isRecord(reason)) return blockerText(reason);
  return '';
}

/** Nome de exibição em análise só limita o envio até a aprovação. */
function isDisplayNameReason(reason: unknown): boolean {
  const text = reasonText(reason);
  if (!text || mentionsBlockedUserInitiated(text)) return false;
  return (
    /display name/i.test(text) &&
    /not\s+(been\s+)?(yet\s+)?approved|hasn'?t\s+been\s+approved|pending|under review/i.test(text)
  );
}

function entityReasons(
  entity: HealthEntity,
  key: 'blockers' | 'errors' | 'additional_info',
): unknown[] {
  const value = entity[key];
  return Array.isArray(value) ? value : [];
}

/**
 * Uma entidade LIMITED só é inofensiva às respostas quando todos os motivos
 * próprios são conhecidos. PHONE_NUMBER precisa do nome de exibição pendente;
 * WABA aceita apenas pagamento/billing de conversas iniciadas; BUSINESS não
 * tem motivo próprio (herda da WABA); APP precisa estar AVAILABLE.
 */
function acceptsLimitedEntity(entity: HealthEntity): boolean {
  const type = uppercase(entity['entity_type']);
  const blockers = entityReasons(entity, 'blockers');
  const errors = entityReasons(entity, 'errors');
  const info = entityReasons(entity, 'additional_info');
  if (type === 'PHONE_NUMBER') {
    const reasons = [...blockers, ...errors, ...info];
    return reasons.length > 0 && reasons.every(isDisplayNameReason);
  }
  if (type === 'WABA') {
    return (
      [...blockers, ...errors].every(isBusinessInitiatedBlocker) &&
      info.every(isBusinessInitiatedBillingInfo)
    );
  }
  if (type === 'BUSINESS') {
    return blockers.length === 0 && errors.length === 0 && info.length === 0;
  }
  return false;
}

/**
 * Só aceita a limitação quando cada entidade LIMITED tem motivos conhecidos e
 * inofensivos às respostas. Qualquer motivo desconhecido, entidade bloqueada,
 * APP indisponível ou número limitado sem motivo próprio mantém a atenção.
 */
function isBusinessInitiatedOnlyLimit(health: KapsoPhoneHealth): boolean {
  const entities = healthEntities(health);
  if (entities.some((entity) => uppercase(entity['can_send_message']) === 'BLOCKED')) return false;
  if (
    entities.some(
      (entity) =>
        uppercase(entity['entity_type']) === 'APP' &&
        uppercase(entity['can_send_message']) !== 'AVAILABLE',
    )
  ) {
    return false;
  }
  let reasons = 0;
  for (const entity of entities) {
    if (uppercase(entity['can_send_message']) !== 'LIMITED') continue;
    if (!acceptsLimitedEntity(entity)) return false;
    reasons +=
      entityReasons(entity, 'blockers').length +
      entityReasons(entity, 'errors').length +
      entityReasons(entity, 'additional_info').length;
  }
  return reasons > 0;
}

/**
 * Traduz a resposta da sonda da Kapso nos três estados do produto. O estado
 * `disconnected` sempre vence `attention`: um número caído não pode aparecer
 * como "só atenção".
 */
export function classifyPhoneHealth(result: KapsoPhoneHealth): PhoneHealthClassification {
  const connection = checkStatus(result, 'phone_number_connection', 'status');
  const access = checkStatus(result, 'phone_number_access', 'status');
  if (connection === 'DISCONNECTED' || access === 'DISCONNECTED') {
    return { status: DISCONNECTED, reasonCode: 'phone_disconnected' };
  }
  if (hasInvalidToken(result)) {
    return { status: DISCONNECTED, reasonCode: 'token_invalid' };
  }

  const blocked = healthEntities(result).filter(
    (entity) => uppercase(entity['can_send_message']) === 'BLOCKED',
  );
  if (blocked.some((entity) => uppercase(entity['entity_type']) === 'PHONE_NUMBER')) {
    return { status: DISCONNECTED, reasonCode: 'messaging_blocked' };
  }

  const messaging =
    checkOverallStatus(result, 'messaging_health') ??
    checkStatus(result, 'messaging_health', 'overall_status') ??
    checkStatus(result, 'messaging_health', 'can_send_message');
  if (messaging === 'BLOCKED') {
    return { status: DISCONNECTED, reasonCode: 'messaging_blocked' };
  }
  if (result.status === 'unhealthy') {
    return { status: DISCONNECTED, reasonCode: 'unhealthy' };
  }

  if (messaging === 'LIMITED') {
    if (isBusinessInitiatedOnlyLimit(result)) {
      return { status: CONNECTED, reasonCode: 'business_initiated_limited' };
    }
    return { status: ATTENTION, reasonCode: 'messaging_limited' };
  }
  if (result.status === 'degraded') {
    return { status: ATTENTION, reasonCode: 'degraded' };
  }
  if (result.status === 'error') {
    return { status: ATTENTION, reasonCode: 'probe_error' };
  }
  return { status: CONNECTED, reasonCode: null };
}

/**
 * Falha temporária da própria sonda (rede, 5xx, 429, token da chave) vira
 * `attention`. O WhatsApp não caiu por isso.
 */
export function classifyProbeFailure(error: unknown): {
  status: 'attention';
  reasonCode: 'probe_error';
  retryAfterSeconds: number | null;
} {
  const retryAfterSeconds = error instanceof KapsoApiError ? error.retryAfterSeconds : null;
  return { status: 'attention', reasonCode: 'probe_error', retryAfterSeconds };
}

export type HealthProbeLimiter = {
  /** Espera uma vaga nas janelas de 1s e 60s do projeto e então roda a tarefa. */
  schedule<T>(projectKey: string, task: () => Promise<T>): Promise<T>;
  /** Nenhuma tarefa do projeto começa antes de `retryAfterSeconds`. */
  backoff(projectKey: string, retryAfterSeconds: number): void;
};

type HealthProbeLimiterOptions = {
  now: () => number;
  /** Injetável para o teste dirigir um relógio falso. */
  sleep?: (milliseconds: number) => Promise<void>;
  perMinute?: number;
  perSecond?: number;
};

type ProjectState = {
  /** Inícios aceitos dentro da última janela de 60s, em ordem crescente. */
  starts: number[];
  blockedUntil: number;
  /** Fila do projeto: serializa a espera pela vaga entre chamadas concorrentes. */
  tail: Promise<void>;
};

const MINUTE_MS = 60_000;
const SECOND_MS = 1_000;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Limite local da sonda, por projeto da Kapso: 5 req/s e 60 req/min, iguais aos
 * da Kapso. É em processo e simples de propósito; a folga real vem do cache de
 * 3 minutos da própria Kapso.
 */
export function createHealthProbeLimiter(options: HealthProbeLimiterOptions): HealthProbeLimiter {
  const now = options.now;
  const sleep = options.sleep ?? defaultSleep;
  const perMinute = options.perMinute ?? 60;
  const perSecond = options.perSecond ?? 5;
  const projects = new Map<string, ProjectState>();

  function stateFor(projectKey: string): ProjectState {
    let state = projects.get(projectKey);
    if (!state) {
      state = { starts: [], blockedUntil: 0, tail: Promise.resolve() };
      projects.set(projectKey, state);
    }
    return state;
  }

  /** 0 quando há vaga; senão quanto esperar até a próxima janela liberar. */
  function waitFor(state: ProjectState, time: number): number {
    const backoffWait = Math.max(0, state.blockedUntil - time);
    const recent = state.starts.filter((start) => time - start < MINUTE_MS);
    let windowWait = 0;
    const inSecond = recent.filter((start) => time - start < SECOND_MS);
    if (inSecond.length >= perSecond && inSecond[0] !== undefined) {
      windowWait = Math.max(windowWait, SECOND_MS - (time - inSecond[0]));
    }
    if (recent.length >= perMinute && recent[0] !== undefined) {
      windowWait = Math.max(windowWait, MINUTE_MS - (time - recent[0]));
    }
    return Math.max(backoffWait, windowWait);
  }

  async function acquire(state: ProjectState): Promise<void> {
    for (;;) {
      const time = now();
      const wait = waitFor(state, time);
      if (wait <= 0) break;
      // Pelo menos 1ms para o relógio falso sempre avançar.
      await sleep(Math.max(1, wait));
    }
    const time = now();
    state.starts = state.starts.filter((start) => time - start < MINUTE_MS);
    state.starts.push(time);
  }

  return {
    schedule(projectKey, task) {
      const state = stateFor(projectKey);
      const slot = state.tail.then(() => acquire(state));
      // A fila nunca fica rejeitada: o erro é de quem chamou, não do próximo.
      state.tail = slot.catch(() => undefined);
      return slot.then(() => task());
    },

    backoff(projectKey, retryAfterSeconds) {
      if (!Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) return;
      const state = stateFor(projectKey);
      state.blockedUntil = Math.max(state.blockedUntil, now() + retryAfterSeconds * 1_000);
    },
  };
}
