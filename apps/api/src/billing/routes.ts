import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ActorScope } from '@pulso/database';
import { parseBillingCustomer, type BillingService } from './service.js';
import { StripeBillingError } from './stripe-client.js';

type BillingActor = {
  authSubject: string;
  tenant: { id: string; name: string; role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN' };
  scope: ActorScope;
};

export type BillingRouteOptions = {
  service: BillingService;
  webhookSecret: string | null;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<BillingActor | null>;
};

const checkoutErrorStatus = {
  forbidden: [403, 'owner_required'],
  conflict: [409, 'subscription_already_exists'],
  provider_error: [502, 'stripe_unavailable'],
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
      checkoutAvailable: result.checkoutAvailable,
      billingEnabled: result.billingEnabled,
      trial: result.trial,
      introOffer: result.introOffer,
    };
  });

  async function checkoutHandler(request: FastifyRequest, reply: FastifyReply) {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const customer = parseBillingCustomer(request.body);
    if (!customer) return reply.code(400).send({ error: 'invalid_billing_customer' });
    const result = await options.service.createCheckout(
      actor.authSubject,
      actor.tenant.id,
      customer,
      actor.scope,
    );
    if (result.status !== 'ok') {
      const [status, error] = checkoutErrorStatus[result.status];
      return reply.code(status).send({ error });
    }
    return reply.code(201).send({ checkoutUrl: result.checkoutUrl });
  }

  app.post('/api/billing/checkout', checkoutHandler);
  // Alias do painel atual: o cartão deixou de ser um caminho separado.
  app.post('/api/billing/card-checkout', checkoutHandler);

  app.post('/api/billing/pix-subscription', async (request, reply) => {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const customer = parseBillingCustomer(request.body);
    if (!customer) return reply.code(400).send({ error: 'invalid_billing_customer' });
    const result = await options.service.createCheckout(
      actor.authSubject,
      actor.tenant.id,
      customer,
      actor.scope,
    );
    if (result.status !== 'ok') {
      const [status, error] = checkoutErrorStatus[result.status];
      return reply.code(status).send({ error });
    }
    return reply.code(201).send({
      subscription: result.subscription,
      checkoutUrl: result.checkoutUrl,
    });
  });

  app.post('/api/billing/portal', async (request, reply) => {
    const actor = await ownerActor(request, reply);
    if (!actor) return;
    const result = await options.service.createPortalSession(
      actor.authSubject,
      actor.tenant.id,
      actor.scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'owner_required' });
    if (result.status === 'not_found') {
      return reply.code(404).send({ error: 'subscription_not_found' });
    }
    if (result.status === 'provider_error') {
      return reply.code(502).send({ error: 'stripe_unavailable' });
    }
    if (result.status === 'disabled') {
      return reply.code(503).send({ error: 'billing_disabled' });
    }
    return reply.code(201).send({ portalUrl: result.portalUrl });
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
      return reply.code(502).send({ error: 'stripe_unavailable' });
    }
    if (result.status === 'disabled') {
      return reply.code(503).send({ error: 'billing_disabled' });
    }
    return { subscription: result.subscription };
  });

  if (!options.webhookSecret) return;
  // Escopo próprio com o corpo bruto: a assinatura da Stripe é sobre os
  // bytes exatos recebidos, sem parse nem re-serialização.
  app.register(async (stripeWebhook) => {
    stripeWebhook.removeAllContentTypeParsers();
    stripeWebhook.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );
    stripeWebhook.post('/webhooks/stripe', async (request, reply) => {
      const header = request.headers['stripe-signature'];
      const signature = Array.isArray(header) ? header[0] : header;
      const rawBody = request.body as Buffer;
      let event;
      try {
        event = options.service.verifyWebhookSignature(rawBody, signature ?? '');
      } catch (error) {
        if (error instanceof StripeBillingError && error.kind === 'invalid_signature') {
          return reply.code(400).send({ error: 'invalid_stripe_signature' });
        }
        return reply.code(502).send({ error: 'stripe_unavailable' });
      }
      const result = await options.service.handleWebhook(event);
      // Replay, evento desconhecido e assinatura não encontrada não mudam nada.
      return reply.code(200).send({ status: result.status });
    });
  });
}
