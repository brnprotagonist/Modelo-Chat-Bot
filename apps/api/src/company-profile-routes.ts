import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';
import {
  newestCheck,
  whatsAppConnectionReason,
  type ConnectionCheckRegistry,
} from './whatsapp-health.js';

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const businessHoursDaySchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    open: z.boolean(),
    opensAt: timeSchema,
    closesAt: timeSchema,
  })
  .strict();
const companyProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    address: z.string().trim().max(300),
    phone: z.string().trim().max(40),
    businessHours: z
      .array(businessHoursDaySchema)
      .length(7)
      .refine((days) => new Set(days.map((day) => day.weekday)).size === 7),
  })
  .strict();

export function registerCompanyProfileRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  options: { registry?: ConnectionCheckRegistry } = {},
) {
  const tenantRoute = createTenantRoute({ resolveActor });

  function response(profile: NonNullable<Awaited<ReturnType<typeof database.getCompanyProfile>>>) {
    const { integrationId, ...whatsapp } = profile.whatsapp;
    const state = whatsapp.state;
    return {
      ...profile,
      whatsapp: {
        status: whatsapp.status,
        number: whatsapp.number,
        state,
        checkedAt: newestCheck(
          whatsapp.checkedAt,
          options.registry?.lastCheckedAt(integrationId) ?? null,
        ),
        reason:
          state === 'attention' || state === 'disconnected'
            ? whatsAppConnectionReason(whatsapp.reasonCode ?? 'unknown')
            : null,
        reasonCode: whatsapp.reasonCode,
        sourceEvent: whatsapp.sourceEvent,
      },
    };
  }

  app.get(
    '/api/company-profile',
    tenantRoute({
      handle: async ({ actor }) => {
        const profile = await database.getCompanyProfile(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (!profile) throw new TenantRouteError(404, { error: 'company_profile_not_found' });
        return response(profile);
      },
    }),
  );

  app.put(
    '/api/company-profile',
    tenantRoute({
      gate: (actor) =>
        actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER'
          ? { status: 403, body: { error: 'owner_required' } }
          : null,
      body: companyProfileSchema,
      invalid: 'invalid_company_profile',
      handle: async ({ request, actor, body }) => {
        const result = await database.updateCompanyProfile(
          actor.authSubject,
          actor.tenant.id,
          {
            ...body,
            businessHours: [...body.businessHours].sort((a, b) => a.weekday - b.weekday),
          },
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        const profile = await database.getCompanyProfile(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (!profile) throw new TenantRouteError(404, { error: 'company_profile_not_found' });
        return response(profile);
      },
    }),
  );
}
