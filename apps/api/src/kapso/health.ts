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

/** Forma de pagamento e nome de exibição só travam conversas iniciadas pela empresa. */
function isBusinessInitiatedBlocker(blocker: unknown): boolean {
  if (!isRecord(blocker)) return false;
  if (uppercase(blocker['type']) === 'META_PAYMENT_ELIGIBILITY') return true;
  if (uppercase(blocker['error_code']) === '141006') return true;
  const text = [blocker['error_description'], blocker['possible_solution'], blocker['message']]
    .filter((value): value is string => typeof value === 'string')
    .join(' ');
  return /business[- ]initiated/i.test(text);
}

function isBusinessInitiatedInfo(info: unknown): boolean {
  if (typeof info !== 'string') return false;
  if (/display name/i.test(info) && /approv|review|pending/i.test(info)) return true;
  if (/business[- ]initiated|template/i.test(info) && /payment|billing|block|limit/i.test(info)) {
    return true;
  }
  return /you can still (send|receive)/i.test(info);
}

/**
 * Conta os motivos da limitação. Qualquer motivo fora dos casos iniciados pela
 * empresa (ou uma entidade LIMITED sem motivo) mantém a atenção.
 */
function limitedReasons(health: KapsoPhoneHealth): { total: number; businessInitiated: number } {
  let total = 0;
  let businessInitiated = 0;
  for (const entity of healthEntities(health)) {
    for (const key of ['blockers', 'errors'] as const) {
      const blockers = entity[key];
      for (const blocker of Array.isArray(blockers) ? blockers : []) {
        total += 1;
        if (isBusinessInitiatedBlocker(blocker)) businessInitiated += 1;
      }
    }
    const info = entity['additional_info'];
    for (const item of Array.isArray(info) ? info : []) {
      total += 1;
      if (isBusinessInitiatedInfo(item)) businessInitiated += 1;
    }
  }
  return { total, businessInitiated };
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
    const reasons = limitedReasons(result);
    if (blocked.length === 0 && reasons.total > 0 && reasons.total === reasons.businessInitiated) {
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
