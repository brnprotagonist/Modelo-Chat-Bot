import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { createTenantRoute, type TenantActor } from './tenant-route.js';

const todayPeriodSchema = z.object({ period: z.enum(['hoje', '7', '30']) }).strict();

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Início do dia civil em America/Sao_Paulo (sem horário de verão desde 2019). */
function saoPauloDayStart(now: Date): Date {
  const parts = dayFormatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) throw new Error('invalid_today_period');
  return new Date(`${year}-${month}-${day}T00:00:00-03:00`);
}

export function todayPeriodBounds(
  period: 'hoje' | '7' | '30',
  now: Date = new Date(),
): { from: Date; to: Date } {
  const dayStart = saoPauloDayStart(now);
  const days = period === 'hoje' ? 1 : period === '7' ? 7 : 30;
  return {
    from: new Date(dayStart.getTime() - (days - 1) * 86_400_000),
    to: new Date(dayStart.getTime() + 86_400_000),
  };
}

export function registerTodayRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  app.get(
    '/api/today',
    tenantRoute({
      query: todayPeriodSchema,
      invalid: 'invalid_today_period',
      handle: ({ actor, query }) => {
        const period = todayPeriodBounds(query.period);
        return database.getTodaySummary(
          actor.user.id,
          actor.tenant.id,
          period,
          actor.scope,
        );
      },
    }),
  );
}
