import type {
  RecordWhatsappHealthInput,
  WhatsAppHealthStatus,
  WhatsappConnectionStateView,
  WhatsappHealthProbeTarget,
} from '@pulso/database';
import { untilNextHourSlot, untilNextRecoverySlot } from '../idle-worker-scheduler.js';
import type { HealthProbeLimiter, PhoneHealthStatus } from '../kapso/health.js';
import { classifyPhoneHealth, classifyProbeFailure } from '../kapso/health.js';
import type { KapsoClient, KapsoPhoneHealth } from '../kapso/client.js';
import { newestCheck, type ConnectionCheckRegistry } from '../whatsapp-health.js';

/** Sem evento nenhum, o canal é descoberto em até 15 minutos. */
export const CONNECTION_PROBE_INTERVAL_MS = 15 * 60_000;
/** A Kapso guarda a resposta de saúde por 3 minutos; abrir o painel respeita isso. */
export const PANEL_PROBE_CACHE_MS = 3 * 60_000;
/** Dez dias sem eco do app do dono pedem o lembrete preventivo. */
export const ECHO_REMINDER_AGE_MS = 10 * 24 * 60 * 60_000;
/** Uma falha isolada da sonda não é aviso; três seguidas são. */
export const PROBE_ERROR_ATTENTION_THRESHOLD = 3;

export type MonitorClassification = {
  status: PhoneHealthStatus;
  /** Códigos da sonda mais o lembrete de 10 dias sem eco do app. */
  reasonCode: string | null;
};

export type ProbeResult = {
  classification: MonitorClassification;
  checks: KapsoPhoneHealth | null;
};

export type ProbeOne = (target: WhatsappHealthProbeTarget, apiKey: string) => Promise<ProbeResult>;

/** Sonda que fala só com a Kapso: a decisão de gravar é do monitor. */
export function createKapsoHealthProbe(input: {
  client: Pick<KapsoClient, 'getPhoneNumberHealth'>;
  limiter: HealthProbeLimiter;
}): ProbeOne {
  return async (target, apiKey) => {
    const project = target.kapsoProjectId ?? target.tenantId;
    try {
      const health = await input.limiter.schedule(project, () =>
        input.client.getPhoneNumberHealth(apiKey, target.phoneNumberId),
      );
      return { classification: classifyPhoneHealth(health), checks: health };
    } catch (error) {
      const failure = classifyProbeFailure(error);
      if (failure.retryAfterSeconds !== null) {
        input.limiter.backoff(project, failure.retryAfterSeconds);
      }
      return { classification: failure, checks: null };
    }
  };
}

export type ApplyConnectionResultInput = {
  tenantId: string;
  state: WhatsAppHealthStatus;
  reasonCode: string | null;
  /** `false` para uma falha de sonda que ainda não chegou a três seguidas. */
  alert: boolean;
  now: Date;
};

export type ConnectionMonitorOptions = {
  listTargets(): Promise<WhatsappHealthProbeTarget[]>;
  /** Integrações caídas: só um evento de reconexão as devolve à sonda. */
  listDisconnectedIntegrationIds(): Promise<ReadonlySet<string>>;
  /** Chave da Kapso do projeto; `null` quando o número não tem sonda possível. */
  resolveApiKey(projectId: string): Promise<string | null>;
  probe: ProbeOne;
  recordWhatsappHealth(input: RecordWhatsappHealthInput): Promise<boolean>;
  markEchoReminderSent(tenantId: string, integrationId: string, at: Date): Promise<boolean>;
  applyConnectionResult(input: ApplyConnectionResultInput): Promise<unknown>;
  getConnectionState(tenantId: string): Promise<WhatsappConnectionStateView>;
  registry: ConnectionCheckRegistry;
  clock?: () => Date;
  intervalMs?: number;
  autoStart?: boolean;
  logger?: { error(bindings: Record<string, unknown>, message?: string): void };
};

function isProbeError(classification: MonitorClassification): boolean {
  return classification.status === 'attention' && classification.reasonCode === 'probe_error';
}

/**
 * Loop de 15 minutos do canal WhatsApp. Mantém os alvos e a última classificação
 * em memória e só toca o banco quando o estado ou o motivo mudam, mais uma vez
 * por hora para atualizar `health_checked_at`. Assim o Neon fica suspenso quando
 * nada acontece, sem deixar de descobrir uma queda sem evento.
 */
export function createConnectionMonitor(options: ConnectionMonitorOptions) {
  const clock = options.clock ?? (() => new Date());
  const intervalMs = options.intervalMs ?? CONNECTION_PROBE_INTERVAL_MS;
  const registry = options.registry;

  let targets: WhatsappHealthProbeTarget[] = [];
  let disconnected: ReadonlySet<string> = new Set();
  let loaded = false;
  let nextTargetRefreshAt = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;

  const lastKnown = new Map<string, { status: WhatsAppHealthStatus; reasonCode: string | null }>();
  const probeErrors = new Map<string, number>();
  const nextSlotWriteAt = new Map<string, number>();
  const apiKeys = new Map<string, string | null>();

  /** A gravação de `health_checked_at` continua de hora em hora, não no slot ocioso. */
  function nextSlot(now: Date): number {
    return now.getTime() + untilNextHourSlot(now.getTime());
  }

  function noteTargetEcho(tenantId: string, integrationId: string, at: Date) {
    const target = targets.find(
      (candidate) => candidate.tenantId === tenantId && candidate.integrationId === integrationId,
    );
    if (!target) return;
    if (!target.lastAppEchoAt || at.getTime() > target.lastAppEchoAt.getTime()) {
      target.lastAppEchoAt = at;
      target.echoReminderSentAt = null;
    }
  }

  async function refreshTargets(): Promise<void> {
    const [listed, down] = await Promise.all([
      options.listTargets(),
      options.listDisconnectedIntegrationIds(),
    ]);
    targets = listed;
    disconnected = down;
    loaded = true;
    nextTargetRefreshAt = nextSlot(clock());
  }

  async function apiKeyFor(target: WhatsappHealthProbeTarget): Promise<string | null> {
    if (!target.kapsoProjectId) return null;
    if (!apiKeys.has(target.kapsoProjectId)) {
      apiKeys.set(target.kapsoProjectId, await options.resolveApiKey(target.kapsoProjectId));
    }
    return apiKeys.get(target.kapsoProjectId) ?? null;
  }

  /** Dez dias sem eco: atenção preventiva até um eco novo devolver o canal. */
  function echoReminderDue(target: WhatsappHealthProbeTarget, now: Date): boolean {
    return (
      target.lastAppEchoAt !== null &&
      now.getTime() - target.lastAppEchoAt.getTime() >= ECHO_REMINDER_AGE_MS
    );
  }

  function effectiveResult(
    target: WhatsappHealthProbeTarget,
    classification: MonitorClassification,
    now: Date,
  ): MonitorClassification {
    if (classification.status === 'disconnected') return classification;
    if (echoReminderDue(target, now)) {
      return { status: 'attention', reasonCode: 'app_inactivity_reminder' };
    }
    return classification;
  }

  async function probeTarget(target: WhatsappHealthProbeTarget, now: Date): Promise<void> {
    if (disconnected.has(target.integrationId)) return;
    const apiKey = await apiKeyFor(target);
    if (!apiKey) return;

    const result = await options.probe(target, apiKey);
    const classification = effectiveResult(target, result.classification, now);
    registry.noteChecked(target.integrationId, now);

    const previous = lastKnown.get(target.integrationId);
    const changed =
      !previous ||
      previous.status !== classification.status ||
      previous.reasonCode !== classification.reasonCode;
    const slotWrite = now.getTime() >= (nextSlotWriteAt.get(target.integrationId) ?? 0);
    if (changed || slotWrite) {
      await options.recordWhatsappHealth({
        tenantId: target.tenantId,
        integrationId: target.integrationId,
        status: classification.status,
        checks: result.checks,
        checkedAt: now,
        reasonCode: classification.reasonCode,
      });
      nextSlotWriteAt.set(target.integrationId, nextSlot(now));
    }
    if (changed) {
      lastKnown.set(target.integrationId, {
        status: classification.status,
        reasonCode: classification.reasonCode,
      });
    }

    let alert = classification.status !== 'connected';
    let crossedProbeErrorThreshold = false;
    if (isProbeError(classification)) {
      const failures = (probeErrors.get(target.integrationId) ?? 0) + 1;
      probeErrors.set(target.integrationId, failures);
      alert = failures >= PROBE_ERROR_ATTENTION_THRESHOLD;
      crossedProbeErrorThreshold = failures === PROBE_ERROR_ATTENTION_THRESHOLD;
    } else {
      probeErrors.delete(target.integrationId);
    }

    // Os alertas só tocam o banco quando algo mudou, quando a sonda cruzou o
    // limite de falhas ou na janela de gravação do slot (que também cobre o
    // lembrete de 24 h). Um número estável não acorda o Neon a cada 15 min.
    if (changed || slotWrite || crossedProbeErrorThreshold) {
      await options.applyConnectionResult({
        tenantId: target.tenantId,
        state: classification.status,
        reasonCode: classification.reasonCode,
        alert,
        now,
      });
    }

    if (classification.reasonCode === 'app_inactivity_reminder' && !target.echoReminderSentAt) {
      // Um lembrete por ciclo; o próximo eco do app zera a marca.
      if (await options.markEchoReminderSent(target.tenantId, target.integrationId, now)) {
        target.echoReminderSentAt = now;
      }
    }
  }

  async function tick(now: Date = clock()): Promise<void> {
    if (stopped || running) return;
    running = true;
    try {
      if (!loaded || now.getTime() >= nextTargetRefreshAt) await refreshTargets();
      for (const target of targets) {
        try {
          await probeTarget(target, now);
        } catch (error) {
          options.logger?.error(
            {
              event: 'connection_probe_failed',
              tenantId: target.tenantId,
              reason: error instanceof Error ? error.message : 'unknown error',
            },
            'connection probe failed',
          );
        }
      }
    } finally {
      running = false;
    }
  }

  /**
   * Probe ao abrir o painel: respeita o cache de 3 minutos da Kapso e devolve
   * sem chamada cara quando a checagem é nova ou o número não tem como ser
   * sondado. A empresa vem sempre da sessão.
   */
  async function probeForTenant(tenantId: string): Promise<boolean> {
    if (stopped) return false;
    const connection = await options.getConnectionState(tenantId);
    if (!connection.integrationId) return false;
    const last = newestCheck(
      connection.checkedAt,
      registry.lastCheckedAt(connection.integrationId),
    );
    if (last && clock().getTime() - last.getTime() < PANEL_PROBE_CACHE_MS) return false;

    await refreshTargets();
    const target = targets.find(
      (candidate) =>
        candidate.tenantId === tenantId && candidate.integrationId === connection.integrationId,
    );
    if (!target) return false;
    const before = registry.lastCheckedAt(target.integrationId)?.getTime() ?? 0;
    await probeTarget(target, clock());
    return (registry.lastCheckedAt(target.integrationId)?.getTime() ?? 0) > before;
  }

  async function run(): Promise<void> {
    await tick();
  }

  /**
   * Sem intervalo injetado, as rodadas caem em múltiplos de 15 min a partir do
   * horário comum dos workers ociosos. A gravação de hora em hora coincide
   * com o momento em que eles já acordaram o Neon.
   */
  function nextDelay(): number {
    if (options.intervalMs !== undefined) return intervalMs;
    const delay = untilNextRecoverySlot(clock().getTime()) % intervalMs;
    return delay === 0 ? intervalMs : delay;
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void run()
        .catch((error: unknown) => {
          options.logger?.error(
            {
              event: 'connection_monitor_failed',
              reason: error instanceof Error ? error.message : 'unknown error',
            },
            'connection monitor failed',
          );
        })
        .finally(schedule);
    }, nextDelay());
    timer.unref();
  }

  async function start(): Promise<void> {
    if (stopped) return;
    await refreshTargets();
    void run().catch((error: unknown) => {
      options.logger?.error(
        {
          event: 'connection_monitor_failed',
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'connection monitor failed',
      );
    });
    schedule();
  }

  return {
    start,
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    tick,
    async refreshTargets() {
      await refreshTargets();
    },
    /** Um eco novo reinicia o ciclo do lembrete sem tocar no banco. */
    noteAppEcho: noteTargetEcho,
    probeForTenant,
  };
}

export type ConnectionMonitor = ReturnType<typeof createConnectionMonitor>;
