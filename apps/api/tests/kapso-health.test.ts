import { describe, expect, it } from 'vitest';
import {
  KapsoApiError,
  type KapsoPhoneHealth,
  type KapsoPhoneHealthCheck,
} from '../src/kapso/client.js';
import {
  classifyPhoneHealth,
  classifyProbeFailure,
  createHealthProbeLimiter,
} from '../src/kapso/health.js';

function check(input: Partial<KapsoPhoneHealthCheck> = {}): KapsoPhoneHealthCheck {
  return {
    passed: input.passed ?? null,
    overallStatus: input.overallStatus ?? null,
    details: input.details ?? null,
    error: input.error ?? null,
  };
}

function phoneHealth(input: {
  status?: KapsoPhoneHealth['status'];
  checks?: Record<string, KapsoPhoneHealthCheck>;
}): KapsoPhoneHealth {
  return {
    status: input.status ?? 'healthy',
    timestamp: '2026-11-22T10:00:00Z',
    retryAfter: null,
    error: null,
    checks: input.checks ?? {},
  };
}

/** Payload real da Kapso para um número que só está limitado a iniciar conversas. */
function businessInitiatedLimitedHealth(): KapsoPhoneHealth {
  return phoneHealth({
    status: 'degraded',
    checks: {
      phone_number_connection: check({ passed: true, details: { status: 'CONNECTED' } }),
      messaging_health: check({
        passed: false,
        overallStatus: 'LIMITED',
        details: {
          can_send_message: 'LIMITED',
          entities: [
            {
              entity_type: 'PHONE_NUMBER',
              id: '1456254564243516',
              can_send_message: 'LIMITED',
              additional_info: [
                'Your display name has not been approved yet. Your message limit will increase after the display name is approved.',
              ],
            },
            {
              entity_type: 'WABA',
              id: '987654321098765',
              can_send_message: 'LIMITED',
              blockers: [
                {
                  type: 'meta_payment_eligibility',
                  error_code: '141006',
                  error_description:
                    'There is an error with the payment method. This will block business initiated conversations.',
                  possible_solution: 'Add a new payment method to the account.',
                },
              ],
              additional_info: [
                'Billing needs attention for this WhatsApp account. Some business-initiated messages may not be delivered until the issue is resolved.',
              ],
            },
            { entity_type: 'BUSINESS', id: '456789012345678', can_send_message: 'LIMITED' },
            { entity_type: 'APP', id: '789012345678901', can_send_message: 'AVAILABLE' },
          ],
        },
      }),
    },
  });
}

describe('classifyPhoneHealth', () => {
  it('treats a healthy payload as connected', () => {
    const health = phoneHealth({
      checks: {
        phone_number_connection: check({ passed: true, details: { status: 'CONNECTED' } }),
        messaging_health: check({ passed: true, details: { overall_status: 'AVAILABLE' } }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({ status: 'connected', reasonCode: null });
  });

  it('treats degraded as attention and includes the degraded reason', () => {
    expect(classifyPhoneHealth(phoneHealth({ status: 'degraded' }))).toEqual({
      status: 'attention',
      reasonCode: 'degraded',
    });
  });

  it('treats a probe error status as attention, not a disconnection', () => {
    expect(classifyPhoneHealth(phoneHealth({ status: 'error' }))).toEqual({
      status: 'attention',
      reasonCode: 'probe_error',
    });
  });

  it('treats a plain unhealthy payload as disconnected', () => {
    expect(classifyPhoneHealth(phoneHealth({ status: 'unhealthy' }))).toEqual({
      status: 'disconnected',
      reasonCode: 'unhealthy',
    });
  });

  it('maps DISCONNECTED to disconnected and disconnected wins over attention', () => {
    const health = phoneHealth({
      status: 'degraded',
      checks: {
        phone_number_connection: check({ passed: false, details: { status: 'DISCONNECTED' } }),
        messaging_health: check({ passed: false, details: { overall_status: 'LIMITED' } }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'disconnected',
      reasonCode: 'phone_disconnected',
    });

    // A sonda pode negar a queda no `status`; o check vale mais.
    const healthyOverall = phoneHealth({
      status: 'healthy',
      checks: {
        phone_number_connection: check({ passed: false, details: { status: 'DISCONNECTED' } }),
        messaging_health: check({ passed: true, details: { overall_status: 'AVAILABLE' } }),
      },
    });
    expect(classifyPhoneHealth(healthyOverall)).toEqual({
      status: 'disconnected',
      reasonCode: 'phone_disconnected',
    });
  });

  it('ignores UNKNOWN as the docs say', () => {
    const health = phoneHealth({
      checks: {
        phone_number_connection: check({ passed: null, details: { status: 'UNKNOWN' } }),
        messaging_health: check({ passed: true, details: { overall_status: 'AVAILABLE' } }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({ status: 'connected', reasonCode: null });
  });

  it('treats messaging LIMITED as attention even with a healthy overall status', () => {
    const health = phoneHealth({
      status: 'healthy',
      checks: {
        messaging_health: check({ passed: false, details: { overall_status: 'LIMITED' } }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('keeps a number connected when the limit only affects business-initiated messages', () => {
    expect(classifyPhoneHealth(businessInitiatedLimitedHealth())).toEqual({
      status: 'connected',
      reasonCode: 'business_initiated_limited',
    });
  });

  it('keeps attention when the number can receive but cannot reply', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[0] = {
      entity_type: 'PHONE_NUMBER',
      can_send_message: 'LIMITED',
      additional_info: ['You can still receive messages, but you cannot reply'],
    };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('keeps attention when the limited number has no reason of its own', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[0] = { entity_type: 'PHONE_NUMBER', can_send_message: 'LIMITED' };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('keeps attention when user-initiated conversations are also blocked', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[1] = {
      entity_type: 'WABA',
      can_send_message: 'LIMITED',
      blockers: [
        {
          type: 'meta_payment_eligibility',
          error_code: '141006',
          error_description: 'There is an error with the payment method.',
        },
      ],
      additional_info: ['Business-initiated and user-initiated conversations are blocked.'],
    };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('accepts a numeric 141006 error code from the Meta errors list', () => {
    const health = phoneHealth({
      status: 'degraded',
      checks: {
        messaging_health: check({
          passed: false,
          overallStatus: 'LIMITED',
          details: {
            can_send_message: 'LIMITED',
            entities: [
              {
                entity_type: 'WABA',
                can_send_message: 'LIMITED',
                errors: [
                  {
                    error_code: 141006,
                    error_description: 'There is an error with the payment method.',
                  },
                ],
              },
            ],
          },
        }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'connected',
      reasonCode: 'business_initiated_limited',
    });
  });

  it('keeps attention when the business entity carries its own blocker', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[2] = {
      entity_type: 'BUSINESS',
      can_send_message: 'LIMITED',
      blockers: [
        {
          type: 'meta_payment_eligibility',
          error_code: '141006',
          error_description: 'There is an error with the payment method.',
        },
      ],
    };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('keeps attention when the app entity is not available', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[3] = { entity_type: 'APP', can_send_message: 'LIMITED' };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('reads the same payment limit from the Meta errors list', () => {
    const health = phoneHealth({
      status: 'degraded',
      checks: {
        messaging_health: check({
          passed: false,
          overallStatus: 'LIMITED',
          details: {
            can_send_message: 'LIMITED',
            entities: [
              {
                entity_type: 'WABA',
                can_send_message: 'LIMITED',
                errors: [
                  {
                    error_code: '141006',
                    error_description: 'There is an error with the payment method.',
                  },
                ],
              },
            ],
          },
        }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'connected',
      reasonCode: 'business_initiated_limited',
    });
  });

  it('keeps attention for a blocker that is not only about business-initiated messages', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[1] = {
      entity_type: 'WABA',
      can_send_message: 'LIMITED',
      blockers: [
        {
          type: 'account_quality',
          error_description: 'Messaging is limited while the account quality recovers.',
        },
      ],
    };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('keeps attention when a limitation reason is unknown', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[0] = {
      entity_type: 'PHONE_NUMBER',
      can_send_message: 'LIMITED',
      additional_info: ['Your quality rating is low.'],
    };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('treats a BLOCKED phone number entity as disconnected even when messaging is limited', () => {
    const health = businessInitiatedLimitedHealth();
    const entities = health.checks['messaging_health']!.details!['entities'] as Array<
      Record<string, unknown>
    >;
    entities[0] = { entity_type: 'PHONE_NUMBER', can_send_message: 'BLOCKED' };
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'disconnected',
      reasonCode: 'messaging_blocked',
    });
  });

  it('keeps attention when messaging is LIMITED without any detail', () => {
    const health = phoneHealth({
      status: 'degraded',
      checks: {
        messaging_health: check({
          passed: false,
          overallStatus: 'LIMITED',
          details: { can_send_message: 'LIMITED', entities: [] },
        }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'attention',
      reasonCode: 'messaging_limited',
    });
  });

  it('treats messaging BLOCKED as disconnected even with a degraded overall status', () => {
    expect(
      classifyPhoneHealth(
        phoneHealth({
          status: 'degraded',
          checks: {
            messaging_health: check({ passed: false, details: { overall_status: 'BLOCKED' } }),
          },
        }),
      ),
    ).toEqual({ status: 'disconnected', reasonCode: 'messaging_blocked' });
  });

  it('reads BLOCKED from details.can_send_message when overall_status is absent', () => {
    expect(
      classifyPhoneHealth(
        phoneHealth({
          checks: {
            messaging_health: check({ passed: false, details: { can_send_message: 'BLOCKED' } }),
          },
        }),
      ),
    ).toEqual({ status: 'disconnected', reasonCode: 'messaging_blocked' });
  });

  it('reads the overall status from the check level like the API documents', () => {
    expect(
      classifyPhoneHealth(
        phoneHealth({
          status: 'degraded',
          checks: {
            messaging_health: check({ passed: false, overallStatus: 'LIMITED' }),
          },
        }),
      ),
    ).toEqual({ status: 'attention', reasonCode: 'messaging_limited' });

    expect(
      classifyPhoneHealth(
        phoneHealth({
          status: 'unhealthy',
          checks: {
            messaging_health: check({ passed: false, overallStatus: 'BLOCKED' }),
          },
        }),
      ),
    ).toEqual({ status: 'disconnected', reasonCode: 'messaging_blocked' });
  });

  it('treats an invalid token as disconnected', () => {
    expect(
      classifyPhoneHealth(
        phoneHealth({
          status: 'healthy',
          checks: { token_validity: check({ passed: false, details: { valid: false } }) },
        }),
      ),
    ).toEqual({ status: 'disconnected', reasonCode: 'token_invalid' });

    expect(
      classifyPhoneHealth(
        phoneHealth({
          status: 'unhealthy',
          checks: {
            phone_number_access: check({
              passed: false,
              error:
                'Meta Graph API error: 400 - {"error" => {"message" => "Invalid OAuth access token - Cannot parse access token", "type" => "OAuthException", "code" => 190}}',
            }),
          },
        }),
      ),
    ).toEqual({ status: 'disconnected', reasonCode: 'token_invalid' });
  });

  it('keeps a healthy number connected when webhooks fail to verify', () => {
    const health = phoneHealth({
      checks: {
        webhook_verified: check({ passed: false, error: 'Webhook not yet verified by Meta' }),
      },
    });
    expect(classifyPhoneHealth(health)).toEqual({ status: 'connected', reasonCode: null });
  });
});

describe('classifyProbeFailure', () => {
  it('turns a transport failure into attention', () => {
    expect(classifyProbeFailure(new Error('fetch failed'))).toEqual({
      status: 'attention',
      reasonCode: 'probe_error',
      retryAfterSeconds: null,
    });
  });

  it('carries retry_after from the API error', () => {
    expect(classifyProbeFailure(new KapsoApiError(429, 'Rate limit exceeded', 7))).toEqual({
      status: 'attention',
      reasonCode: 'probe_error',
      retryAfterSeconds: 7,
    });
    expect(classifyProbeFailure(new KapsoApiError(500, 'boom'))).toMatchObject({
      retryAfterSeconds: null,
    });
  });
});

/** Maior quantidade de inícios dentro de qualquer janela deslizante. */
function maxStartsInWindow(starts: number[], windowMs: number): number {
  let max = 0;
  for (const start of starts) {
    max = Math.max(
      max,
      starts.filter((other) => other >= start && other < start + windowMs).length,
    );
  }
  return max;
}

function fakeClock(start = 0) {
  let clock = start;
  return {
    now: () => clock,
    // Deixa as outras filas rodarem antes de o tempo passar, como no relógio real.
    sleep: async (milliseconds: number) => {
      await new Promise((resolve) => setImmediate(resolve));
      clock += milliseconds;
    },
  };
}

describe('createHealthProbeLimiter', () => {
  it('keeps 150 tasks of one project at 5/s and 60/min', async () => {
    const clock = fakeClock();
    const limiter = createHealthProbeLimiter({ now: clock.now, sleep: clock.sleep });
    const starts: number[] = [];

    await Promise.all(
      Array.from({ length: 150 }, () =>
        limiter.schedule('project-1', async () => {
          starts.push(clock.now());
        }),
      ),
    );

    expect(starts).toHaveLength(150);
    expect(maxStartsInWindow(starts, 1_000)).toBeLessThanOrEqual(5);
    expect(maxStartsInWindow(starts, 60_000)).toBeLessThanOrEqual(60);
  });

  it('does not delay a second project with the first project queue', async () => {
    const clock = fakeClock();
    const limiter = createHealthProbeLimiter({ now: clock.now, sleep: clock.sleep });
    const startedAt: Record<string, number> = {};

    limiter.backoff('project-a', 120);
    const blocked = limiter
      .schedule('project-a', async () => {
        startedAt['project-a'] = clock.now();
      })
      .then(() => undefined);
    const free = limiter
      .schedule('project-b', async () => {
        startedAt['project-b'] = clock.now();
      })
      .then(() => undefined);

    await Promise.all([blocked, free]);

    expect(startedAt['project-b']).toBe(0);
    expect(startedAt['project-a']).toBe(120_000);
  });

  it('keeps the per-project buckets separate when one project is busy', async () => {
    const clock = fakeClock();
    const limiter = createHealthProbeLimiter({ now: clock.now, sleep: clock.sleep });
    const busyStarts: number[] = [];

    for (let index = 0; index < 5; index += 1) {
      await limiter.schedule('project-a', async () => {
        busyStarts.push(clock.now());
      });
    }

    let otherStart = -1;
    await limiter.schedule('project-b', async () => {
      otherStart = clock.now();
    });

    expect(maxStartsInWindow(busyStarts, 1_000)).toBe(5);
    expect(otherStart).toBe(0);
  });

  it('waits for the backoff before starting the next task', async () => {
    const clock = fakeClock(1_000);
    const limiter = createHealthProbeLimiter({ now: clock.now, sleep: clock.sleep });
    let startedAt = -1;

    limiter.backoff('project-1', 30);
    // Um backoff menor depois não encurta o primeiro.
    limiter.backoff('project-1', 10);
    await limiter.schedule('project-1', async () => {
      startedAt = clock.now();
    });

    expect(startedAt).toBe(31_000);
  });

  it('ignores a zero or invalid backoff', async () => {
    const clock = fakeClock(5_000);
    const limiter = createHealthProbeLimiter({ now: clock.now, sleep: clock.sleep });
    let startedAt = -1;

    limiter.backoff('project-1', 0);
    limiter.backoff('project-1', Number.NaN);
    await limiter.schedule('project-1', async () => {
      startedAt = clock.now();
    });

    expect(startedAt).toBe(5_000);
  });

  it('propagates task errors without breaking the project queue', async () => {
    const clock = fakeClock();
    const limiter = createHealthProbeLimiter({ now: clock.now, sleep: clock.sleep });

    await expect(
      limiter.schedule('project-1', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(limiter.schedule('project-1', async () => 'ok')).resolves.toBe('ok');
  });
});
