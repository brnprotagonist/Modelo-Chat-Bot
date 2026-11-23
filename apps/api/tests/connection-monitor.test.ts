import { describe, expect, it } from 'vitest';
import type { RecordWhatsappHealthInput, WhatsappHealthProbeTarget } from '@pulso/database';
import {
  createConnectionMonitor,
  createKapsoHealthProbe,
  type ApplyConnectionResultInput,
  type MonitorClassification,
  type ProbeResult,
} from '../src/alerts/connection-monitor.js';
import type { KapsoPhoneHealth } from '../src/kapso/client.js';
import { createHealthProbeLimiter } from '../src/kapso/health.js';
import { createConnectionCheckRegistry } from '../src/whatsapp-health.js';

const start = new Date('2026-11-23T14:00:00.000Z');

function fakeClock(initial: Date) {
  let time = initial.getTime();
  return {
    now: () => time,
    date: () => new Date(time),
    advance: (milliseconds: number) => {
      time += milliseconds;
    },
    set: (at: Date) => {
      time = at.getTime();
    },
  };
}

function target(overrides: Partial<WhatsappHealthProbeTarget> = {}): WhatsappHealthProbeTarget {
  return {
    tenantId: 'tenant-a',
    integrationId: 'phone-a',
    phoneNumberId: 'phone-a',
    kapsoAccountId: 'account-a',
    kapsoProjectId: 'project-a',
    coexistence: null,
    healthCheckedAt: null,
    lastAppEchoAt: null,
    echoReminderSentAt: null,
    ...overrides,
  };
}

function result(
  status: MonitorClassification['status'],
  reasonCode: string | null = null,
): ProbeResult {
  return { classification: { status, reasonCode }, checks: null };
}

function health(status: KapsoPhoneHealth['status']): KapsoPhoneHealth {
  return { status, timestamp: null, retryAfter: null, error: null, checks: {} };
}

function build(input: {
  targets: WhatsappHealthProbeTarget[];
  results: ProbeResult[];
  disconnected?: string[];
  clock?: ReturnType<typeof fakeClock>;
}) {
  const clock = input.clock ?? fakeClock(start);
  const registry = createConnectionCheckRegistry();
  const writes: RecordWhatsappHealthInput[] = [];
  const applied: ApplyConnectionResultInput[] = [];
  const reminders: Array<{ tenantId: string; integrationId: string; at: Date }> = [];
  const probes: string[] = [];
  const queued = [...input.results];
  const monitor = createConnectionMonitor({
    listTargets: async () => input.targets,
    listDisconnectedIntegrationIds: async () => new Set(input.disconnected ?? []),
    resolveApiKey: async () => 'key',
    probe: async (probed) => {
      probes.push(probed.integrationId);
      return queued.length > 1 ? queued.shift()! : (queued[0] ?? result('connected'));
    },
    recordWhatsappHealth: async (write) => {
      writes.push(write);
      return true;
    },
    markEchoReminderSent: async (tenantId, integrationId, at) => {
      reminders.push({ tenantId, integrationId, at });
      return true;
    },
    applyConnectionResult: async (appliedResult) => {
      applied.push(appliedResult);
      return { opened: null, emailed: false };
    },
    getConnectionState: async (tenantId) => ({
      state: 'connected',
      checkedAt: null,
      reasonCode: null,
      sourceEvent: null,
      integrationId: tenantId === 'tenant-a' ? 'phone-a' : null,
    }),
    registry,
    clock: clock.date,
  });
  return { monitor, clock, registry, writes, applied, reminders, probes };
}

describe('connection monitor', () => {
  it('finds a drop on the next tick, alerts once and writes nothing while the state holds', async () => {
    const fake = build({ targets: [target()], results: [result('disconnected', 'unhealthy')] });
    await fake.monitor.tick(fake.clock.date());
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0]).toMatchObject({
      tenantId: 'tenant-a',
      integrationId: 'phone-a',
      status: 'disconnected',
      reasonCode: 'unhealthy',
      checkedAt: start,
    });
    expect(fake.applied).toEqual([
      {
        tenantId: 'tenant-a',
        state: 'disconnected',
        reasonCode: 'unhealthy',
        alert: true,
        now: start,
      },
    ]);
    expect(fake.registry.lastCheckedAt('phone-a')).toEqual(start);

    fake.clock.advance(15 * 60_000);
    await fake.monitor.tick(fake.clock.date());
    // Estado igual fora da janela do slot: nem saúde nem alertas tocam o banco.
    expect(fake.writes).toHaveLength(1);
    expect(fake.applied).toHaveLength(1);

    // Na janela do slot, a gravação de hora em hora também revisa os alertas
    // (é ela que manda o lembrete de 24 h).
    fake.clock.set(new Date('2026-11-23T15:00:00.000Z'));
    await fake.monitor.tick(fake.clock.date());
    expect(fake.writes).toHaveLength(2);
    expect(fake.applied).toHaveLength(2);
    expect(fake.applied[1]).toMatchObject({ state: 'disconnected', alert: true });

    fake.clock.set(new Date('2026-11-23T14:30:00.000Z'));
    const healthy = build({
      targets: [target()],
      results: [result('connected')],
      clock: fake.clock,
    });
    await healthy.monitor.tick(fake.clock.date());
    expect(healthy.writes[0]).toMatchObject({ status: 'connected', reasonCode: null });
    expect(healthy.applied[0]).toMatchObject({ state: 'connected', alert: false });
  });

  it('refreshes health_checked_at at most once per recovery slot', async () => {
    const fake = build({ targets: [target()], results: [result('connected')] });
    await fake.monitor.tick(fake.clock.date());
    expect(fake.writes).toHaveLength(1);

    fake.clock.set(new Date('2026-11-23T14:45:00.000Z'));
    await fake.monitor.tick(fake.clock.date());
    expect(fake.writes).toHaveLength(1);

    fake.clock.set(new Date('2026-11-23T15:00:00.000Z'));
    await fake.monitor.tick(fake.clock.date());
    expect(fake.writes).toHaveLength(2);
    expect(fake.writes[1]!.checkedAt).toEqual(new Date('2026-11-23T15:00:00.000Z'));
  });

  it('opens attention only on the third consecutive probe error', async () => {
    const fake = build({
      targets: [target()],
      results: [result('attention', 'probe_error')],
    });
    await fake.monitor.tick(fake.clock.date());
    fake.clock.advance(15 * 60_000);
    await fake.monitor.tick(fake.clock.date());
    fake.clock.advance(15 * 60_000);
    await fake.monitor.tick(fake.clock.date());
    // A primeira falha muda o estado; a segunda não toca o banco; a terceira
    // cruza o limite e abre o aviso.
    expect(fake.applied.map((item) => item.alert)).toEqual([false, true]);
    expect(fake.applied[1]).toMatchObject({ state: 'attention', reasonCode: 'probe_error' });
    expect(fake.writes).toHaveLength(1);
  });

  it('turns a 10-day silent coexistence into an attention reminder and one e-mail per cycle', async () => {
    const echo = new Date(start.getTime() - 11 * 24 * 60 * 60_000);
    const fake = build({
      targets: [target({ lastAppEchoAt: echo })],
      results: [result('connected')],
    });
    await fake.monitor.tick(fake.clock.date());
    expect(fake.writes[0]).toMatchObject({
      status: 'attention',
      reasonCode: 'app_inactivity_reminder',
    });
    expect(fake.applied[0]).toMatchObject({
      state: 'attention',
      reasonCode: 'app_inactivity_reminder',
      alert: true,
    });
    expect(fake.reminders).toHaveLength(1);

    fake.clock.advance(15 * 60_000);
    await fake.monitor.tick(fake.clock.date());
    expect(fake.reminders).toHaveLength(1);

    fake.monitor.noteAppEcho('tenant-a', 'phone-a', fake.clock.date());
    fake.clock.advance(15 * 60_000);
    await fake.monitor.tick(fake.clock.date());
    expect(fake.applied.at(-1)).toMatchObject({ state: 'connected' });
    expect(fake.writes.at(-1)).toMatchObject({ status: 'connected' });
  });

  it('skips a number that an event marked as disconnected', async () => {
    const fake = build({
      targets: [target()],
      results: [result('connected')],
      disconnected: ['phone-a'],
    });
    await fake.monitor.tick(fake.clock.date());
    expect(fake.probes).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it('keeps 150 numbers of one project within the shared Kapso limiter', async () => {
    let time = 0;
    const starts: number[] = [];
    const limiter = createHealthProbeLimiter({
      now: () => time,
      sleep: async (milliseconds) => {
        await new Promise((resolve) => setImmediate(resolve));
        time += milliseconds;
      },
    });
    const probe = createKapsoHealthProbe({
      client: {
        async getPhoneNumberHealth() {
          starts.push(time);
          return health('healthy');
        },
      },
      limiter,
    });
    const registry = createConnectionCheckRegistry();
    const monitor = createConnectionMonitor({
      listTargets: async () =>
        Array.from({ length: 150 }, (_, index) =>
          target({ integrationId: `phone-${index}`, phoneNumberId: `phone-${index}` }),
        ),
      listDisconnectedIntegrationIds: async () => new Set<string>(),
      resolveApiKey: async () => 'key',
      probe,
      recordWhatsappHealth: async () => true,
      markEchoReminderSent: async () => true,
      applyConnectionResult: async () => ({}),
      getConnectionState: async () => ({
        state: 'connected',
        checkedAt: null,
        reasonCode: null,
        sourceEvent: null,
        integrationId: null,
      }),
      registry,
      clock: () => new Date(),
    });
    await monitor.tick(new Date());
    expect(starts).toHaveLength(150);
    const maxInWindow = (windowMs: number) => {
      let max = 0;
      for (const start of starts) {
        max = Math.max(
          max,
          starts.filter((other) => other >= start && other < start + windowMs).length,
        );
      }
      return max;
    };
    expect(maxInWindow(1_000)).toBeLessThanOrEqual(5);
    expect(maxInWindow(60_000)).toBeLessThanOrEqual(60);
  });
});
