import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ActorScope } from '@pulso/database';
import {
  asaasWebhookSchema,
  parseBillingCustomer,
  validAsaasToken,
  type BillingService,
} from './service.js';

type BillingActor = {
  authSubject: string;
  tenant: { id: string; name: string; role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN' };
  scope: ActorScope;
};

export type BillingRouteOptions = {
  service: BillingService;
  webhookToken: string | null;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<BillingActor | null>;
};

const pixErrorStatus = {
  forbidden: [403, 'owner_required'],
  conflict: [409, 'subscription_already_exists'],
  provider_error: [502, 'asaas_unavailable'],
  disabled: [503, 'billing_disabled'],
} as const;

export function registerBillingRoutes(app: FastifyInstance, options: BillingRouteOptions) {
  async function ownerActor(request: FastifyRequest, reply: FastifyReply) {
    const actor = await options.resolveActor(request, reply);
    if (!actor) return null;
    // A assinatura é ato do proprietário; suporte da plataforma não a altera.
    if (actor.tenant.role !== 'OWNER') {
      reply.code(403).send({ error: 'owner_required' });
      return null;
    }
    return actor;
  }

  app.get('/api/billing/subscription', async (request, reply) => {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const result = await options.service.getSubscription(
      actor.authSubject,
      actor.tenant.id,
      actor.scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'owner_required' });
    return {
      subscription: result.subscription,
      cardCheckoutAvailable: result.cardCheckoutAvailable,
      billingEnabled: result.billingEnabled,
      trial: result.trial,
    };
  });

  app.post('/api/billing/pix-subscription', async (request, reply) => {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const customer = parseBillingCustomer(request.body);
    if (!customer) return reply.code(400).send({ error: 'invalid_billing_customer' });
    const result = await options.service.createPixSubscription(
      actor.authSubject,
      actor.tenant.id,
      customer,
      actor.scope,
    );
    if (result.status !== 'ok') {
      const [status, error] = pixErrorStatus[result.status];
      return reply.code(status).send({ error });
    }
    return reply.code(201).send({
      subscription: result.subscription,
      pix: result.pix,
    });
  });

  app.post('/api/billing/card-checkout', async (request, reply) => {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const customer = parseBillingCustomer(request.body);
    if (!customer) return reply.code(400).send({ error: 'invalid_billing_customer' });
    const result = await options.service.createCardCheckout(
      actor.authSubject,
      actor.tenant.id,
      customer,
      actor.scope,
    );
    if (result.status === 'not_available') {
      return reply.code(503).send({ error: 'card_checkout_not_available' });
    }
    if (result.status !== 'ok') {
      const [status, error] = pixErrorStatus[result.status];
      return reply.code(status).send({ error });
    }
    return reply.code(201).send({ checkoutUrl: result.checkoutUrl });
  });

  app.post('/api/billing/cancel', async (request, reply) => {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const result = await options.service.cancel(
      actor.authSubject,
      actor.tenant.id,
      actor.tenant.name,
      actor.scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'owner_required' });
    if (result.status === 'not_found') {
      return reply.code(404).send({ error: 'subscription_not_found' });
    }
    if (result.status === 'alert_unavailable') {
      return reply.code(503).send({ error: 'billing_alert_unavailable' });
    }
    if (result.status === 'provider_error') {
      return reply.code(502).send({ error: 'asaas_unavailable' });
    }
    if (result.status === 'disabled') {
      return reply.code(503).send({ error: 'billing_disabled' });
    }
    return { subscription: result.subscription };
  });

  const webhookToken = options.webhookToken;
  if (!webhookToken) return;
  app.post('/webhooks/asaas', async (request, reply) => {
    // Token antes de qualquer parse ou registro: com token errado nada é
    // gravado em billing_webhook_events.
    const header = request.headers['asaas-access-token'];
    const received = (Array.isArray(header) ? header[0] : header) ?? '';
    if (!validAsaasToken(webhookToken, received)) {
      return reply.code(401).send({ error: 'invalid_asaas_token' });
    }
    const parsed = asaasWebhookSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_asaas_webhook' });
    const result = await options.service.handleWebhook(parsed.data);
    // Replay, evento desconhecido e assinatura não encontrada não mudam nada.
    return reply.code(200).send({ status: result.status });
  });
}
