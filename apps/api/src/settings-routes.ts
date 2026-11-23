import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { createInvitationService } from './invitations.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';
import {
  newestCheck,
  whatsAppConnectionView,
  type ConnectionCheckRegistry,
} from './whatsapp-health.js';

const teamPermissionSchema = z.enum([
  'ASSUMIR_CHAT',
  'APROVAR_PAGAMENTOS',
  'VISUALIZAR_ORCAMENTOS',
  'APROVAR_REJEITAR_ORCAMENTOS',
  'GERENCIAR_EQUIPE',
]);
const pixKeyTypeSchema = z.enum(['CPF', 'CNPJ', 'EMAIL', 'PHONE', 'RANDOM']);
const paymentMethodSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    pixKeyType: pixKeyTypeSchema,
    pixKey: z.string().trim().min(1).max(320),
    recipientName: z.string().trim().min(1).max(160),
    isDefault: z.boolean(),
  })
  .strict();
const paymentMethodsSchema = z
  .object({ methods: z.array(paymentMethodSchema).max(5) })
  .strict()
  .refine(
    (value) =>
      value.methods.length === 0 || value.methods.filter((method) => method.isDefault).length === 1,
    { message: 'exactly one default payment method is required' },
  );
const paymentNotIdentifiedTextSchema = z
  .object({ message: z.string().trim().min(1).max(2_000) })
  .strict();
const addTeamMemberSchema = z.object({ email: z.string().trim().email().max(320) }).strict();
const teamPermissionsSchema = z
  .object({ permissions: z.array(teamPermissionSchema).max(5) })
  .strict();
const teamInvitationSchema = z
  .object({
    email: z.string().trim().email().max(320),
    permissions: z.array(teamPermissionSchema).max(5),
  })
  .strict();

function normalizePixKey(type: z.infer<typeof pixKeyTypeSchema>, value: string) {
  const trimmed = value.trim();
  if (type === 'CPF' || type === 'CNPJ') {
    const digits = trimmed.replace(/\D/g, '');
    const expected = type === 'CPF' ? 11 : 14;
    return digits.length === expected ? digits : null;
  }
  if (type === 'EMAIL') {
    return z.string().email().safeParse(trimmed).success ? trimmed.toLowerCase() : null;
  }
  if (type === 'PHONE') {
    const digits = trimmed.replace(/\D/g, '');
    const normalized = trimmed.startsWith('+')
      ? `+${digits}`
      : digits.startsWith('55') && (digits.length === 12 || digits.length === 13)
        ? `+${digits}`
        : `+55${digits}`;
    return /^\+\d{12,15}$/.test(normalized) ? normalized : null;
  }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trimmed)
    ? trimmed.toLowerCase()
    : null;
}

export function registerSettingsRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  invitationService: ReturnType<typeof createInvitationService>,
  options: { billingEnabled: boolean; registry?: ConnectionCheckRegistry },
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  function invitationManager(actor: TenantActor) {
    return {
      authSubject: actor.authSubject,
      tenantId: actor.tenant.id,
      scope: actor.scope,
    } as const;
  }

  app.get(
    '/api/settings',
    tenantRoute({
      handle: async ({ actor }) => {
        const settings = await database.getTenantSettings(
          actor.user.id,
          actor.tenant.id,
          actor.scope,
        );
        const pendingInvites = settings.canManageTeam
          ? await database.listPendingTenantInvitations(invitationManager(actor))
          : [];
        const { state, checkedAt, reasonCode, integrationId, ...whatsapp } = settings.whatsapp;
        return {
          ...settings,
          whatsapp,
          whatsappConnection: whatsAppConnectionView({
            state,
            checkedAt: newestCheck(
              checkedAt,
              options.registry?.lastCheckedAt(integrationId) ?? null,
            ),
            reasonCode,
          }),
          billingEnabled: options.billingEnabled,
          pendingInvites,
        };
      },
    }),
  );
  app.put(
    '/api/settings/payment-methods',
    tenantRoute({
      body: paymentMethodsSchema,
      invalid: 'invalid_payment_methods',
      handle: async ({ request, actor, body }) => {
        const methods = body.methods.map((method) => ({
          ...method,
          pixKey: normalizePixKey(method.pixKeyType, method.pixKey),
        }));
        if (methods.some((method) => method.pixKey === null))
          throw new TenantRouteError(400, { error: 'invalid_pix_key' });
        const normalized = methods.map((method) => ({ ...method, pixKey: method.pixKey! }));
        if (new Set(normalized.map((method) => method.pixKey)).size !== normalized.length)
          throw new TenantRouteError(400, { error: 'duplicate_pix_key' });
        const result = await database.replacePaymentMethods(
          actor.authSubject,
          actor.tenant.id,
          normalized,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        return { paymentMethods: result.paymentMethods };
      },
    }),
  );
  app.put(
    '/api/settings/payment-not-identified-text',
    tenantRoute({
      body: paymentNotIdentifiedTextSchema,
      invalid: 'invalid_payment_not_identified_text',
      handle: async ({ request, actor, body }) => {
        const result = await database.savePaymentNotIdentifiedText(
          actor.authSubject,
          actor.tenant.id,
          body.message,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'invalid')
          throw new TenantRouteError(400, { error: 'invalid_payment_not_identified_text' });
        return { paymentNotIdentifiedText: result.message };
      },
    }),
  );
  app.post(
    '/api/settings/invitations',
    tenantRoute({
      body: teamInvitationSchema,
      invalid: 'invalid_team_invitation',
      handle: async ({ reply, actor, body }) => {
        try {
          const invitation = await invitationService.createInvitation({
            manager: invitationManager(actor),
            tenantName: actor.tenant.name,
            email: body.email,
            inviteeName: null,
            role: 'MEMBER',
            permissions: body.permissions,
          });
          return reply.code(201).send(invitation);
        } catch (error) {
          if (error instanceof Error && error.message === 'invitation_forbidden')
            throw new TenantRouteError(403, { error: 'missing_permission' });
          if (error instanceof Error && /tenant_invitations_one_pending_email/.test(String(error)))
            throw new TenantRouteError(409, { error: 'invitation_already_pending' });
          throw error;
        }
      },
    }),
  );
  app.post(
    '/api/settings/invitations/:invitationId/resend',
    tenantRoute({
      handle: async ({ actor, params }) => {
        try {
          return await invitationService.resendInvitation({
            manager: invitationManager(actor),
            invitationId: (params as { invitationId: string }).invitationId,
            tenantName: actor.tenant.name,
          });
        } catch (error) {
          if (error instanceof Error && error.message === 'invitation_not_pending')
            throw new TenantRouteError(409, { error: 'invitation_not_pending' });
          throw error;
        }
      },
    }),
  );
  app.delete(
    '/api/settings/invitations/:invitationId',
    tenantRoute({
      handle: async ({ reply, actor, params }) => {
        try {
          await invitationService.revokeInvitation({
            manager: invitationManager(actor),
            invitationId: (params as { invitationId: string }).invitationId,
          });
          return reply.code(204).send();
        } catch {
          throw new TenantRouteError(409, { error: 'invitation_not_pending' });
        }
      },
    }),
  );
  app.post(
    '/api/settings/team',
    tenantRoute({
      body: addTeamMemberSchema,
      invalid: 'invalid_team_member',
      handle: async ({ request, reply, actor, body }) => {
        const result = await database.addTeamMember(
          actor.user.id,
          actor.tenant.id,
          body.email,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'identity_not_found')
          throw new TenantRouteError(404, { error: 'member_identity_not_found' });
        if (result.status === 'membership_conflict')
          throw new TenantRouteError(409, { error: 'member_membership_conflict' });
        if (result.status === 'already_member')
          throw new TenantRouteError(409, { error: 'already_member' });
        return reply.code(201).send(result.member);
      },
    }),
  );
  app.put(
    '/api/settings/team/:authSubject/permissions',
    tenantRoute({
      body: teamPermissionsSchema,
      invalid: 'invalid_team_permissions',
      handle: async ({ request, actor, params, body }) => {
        const result = await database.setTeamMemberPermissions(
          actor.user.id,
          actor.tenant.id,
          (params as { authSubject: string }).authSubject,
          body.permissions,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'protected_owner')
          throw new TenantRouteError(403, { error: 'protected_owner' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'team_member_not_found' });
        return result.member;
      },
    }),
  );
  app.delete(
    '/api/settings/team/:authSubject',
    tenantRoute({
      handle: async ({ request, reply, actor, params }) => {
        const result = await database.revokeTeamMember(
          actor.user.id,
          actor.tenant.id,
          (params as { authSubject: string }).authSubject,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'protected_owner')
          throw new TenantRouteError(403, { error: 'protected_owner' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'team_member_not_found' });
        return reply.code(204).send();
      },
    }),
  );
  app.post(
    '/api/settings/playbook/change-request',
    tenantRoute({
      handle: async ({ request, reply, actor }) => {
        const result = await database.requestPlaybookChange(
          actor.user.id,
          actor.tenant.id,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        return reply.code(201).send({ status: 'REQUESTED', requestedAt: result.requestedAt });
      },
    }),
  );
}
