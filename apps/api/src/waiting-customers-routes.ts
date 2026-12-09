import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CONDITION_ACCEPTED_MESSAGE,
  type createDatabase,
  type WaitingCustomerAnswerKind,
} from '@pulso/database';
import type { WhatsAppSendResult, WhatsAppTextSender } from './sales/contracts.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const pendencyParams = z.object({ pendencyId: z.string().uuid() }).strict();

const conditionSchema = z.object({ decision: z.enum(['ACCEPT', 'REFUSE']) }).strict();

const answerSchema = z
  .object({
    message: z.string().trim().min(1).max(2_000),
    saveToAssistant: z.boolean().optional(),
  })
  .strict();

type Database = ReturnType<typeof createDatabase>;

type SendOutcome =
  | { status: 'sent'; messageId: string }
  | { status: 'failed'; failure: 'retryable' | 'permanent' }
  | { status: 'uncertain' };

function classify(result: WhatsAppSendResult): SendOutcome {
  if ('messageId' in result) return { status: 'sent', messageId: result.messageId };
  return result.failure === 'uncertain'
    ? { status: 'uncertain' }
    : { status: 'failed', failure: result.failure };
}

/**
 * Envia uma resposta do pop-up. A reserva no banco acontece antes da Meta:
 * clique duplo não manda duas mensagens e a Pendência só fecha depois que o
 * texto saiu. Diferente de "Assumir conversa", esta ação não inicia o silêncio
 * de 15 minutos — a IA retoma a venda (#463).
 */
async function sendWaitingCustomerAnswer(input: {
  database: Database;
  sender: WhatsAppTextSender;
  actor: TenantActor;
  pendencyId: string;
  kind: WaitingCustomerAnswerKind;
  message: string;
  saveToAssistant?: boolean | undefined;
  correlationId: string | null;
}) {
  const { database, sender, actor, pendencyId, kind, message } = input;
  const reserved = await database.reserveWaitingCustomerAnswer({
    authSubject: actor.authSubject,
    tenantId: actor.tenant.id,
    pendencyId,
    kind,
    message,
    saveToAssistant: input.saveToAssistant,
    correlationId: input.correlationId,
    scope: actor.scope,
  });
  if (reserved.status !== 'ok') return reserved;

  let outcome: SendOutcome;
  try {
    outcome = classify(
      await sender({
        phoneNumberId: reserved.target.phoneNumberId,
        to: reserved.target.to,
        body: message,
      }),
    );
  } catch {
    outcome = { status: 'uncertain' };
  }

  if (outcome.status === 'sent') {
    const completed = await database.completeWaitingCustomerAnswer({
      authSubject: actor.authSubject,
      tenantId: actor.tenant.id,
      pendencyId,
      kind,
      message,
      saveToAssistant: input.saveToAssistant,
      correlationId: input.correlationId,
      scope: actor.scope,
      messageId: outcome.messageId,
    });
    return completed.status === 'ok'
      ? {
          status: 'sent' as const,
          messageId: outcome.messageId,
          savedToAssistant: completed.savedToAssistant,
          idempotent: completed.idempotent,
        }
      : { status: 'uncertain' as const };
  }

  await database.settleWaitingCustomerAnswerAttempt(
    actor.authSubject,
    actor.tenant.id,
    pendencyId,
    reserved.target.conversationId,
    outcome.status === 'failed' ? 'FAILED' : 'UNCERTAIN',
    outcome.status === 'failed' ? outcome.failure : 'WhatsApp send outcome is uncertain',
    actor.scope,
  );
  return outcome;
}

/**
 * Pop-up "Clientes esperando você" (#463).
 *
 * A lista e as respostas são tenant-scoped e exigem a permissão de atender
 * (`ASSUMIR_CHAT`), a mesma do aviso no celular. Orçamento e comprovante
 * continuam usando as rotas próprias; condição e pergunta sem resposta ganham
 * esta rota para enviar o texto e fechar a Pendência sem calar a IA.
 */
export function registerWaitingCustomerRoutes(
  app: FastifyInstance,
  database: Database,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  sender: WhatsAppTextSender | undefined,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  app.get(
    '/api/waiting-customers',
    tenantRoute({
      handle: async ({ actor }) => {
        const list = await database.listWaitingCustomers(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if ('status' in list && list.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        return list;
      },
    }),
  );

  app.post(
    '/api/waiting-customers/:pendencyId/condition',
    tenantRoute({
      params: pendencyParams,
      body: conditionSchema,
      invalid: 'invalid_waiting_condition',
      handle: async ({ request, actor, params, body }) => {
        if (!sender) throw new TenantRouteError(503, { error: 'whatsapp_sender_unavailable' });
        let message = CONDITION_ACCEPTED_MESSAGE;
        if (body.decision === 'REFUSE') {
          const refusal = await database.readConditionRefusalMessage(
            actor.authSubject,
            actor.tenant.id,
            params.pendencyId,
            actor.scope,
          );
          if (refusal.status === 'forbidden')
            throw new TenantRouteError(403, { error: 'missing_permission' });
          if (refusal.status === 'not_found')
            throw new TenantRouteError(404, { error: 'pendency_not_found' });
          message = refusal.message;
        }
        const result = await sendWaitingCustomerAnswer({
          database,
          sender,
          actor,
          pendencyId: params.pendencyId,
          kind: 'CONDITION',
          message,
          correlationId: request.id,
        });
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'pendency_not_found' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'pendency_already_resolved' });
        if (result.status === 'busy')
          throw new TenantRouteError(409, { error: 'conversation_busy' });
        if (result.status === 'invalid')
          throw new TenantRouteError(400, { error: 'invalid_waiting_condition' });
        if (result.status === 'failed')
          throw new TenantRouteError(502, { error: 'waiting_message_failed' });
        if (result.status === 'uncertain')
          throw new TenantRouteError(502, { error: 'waiting_message_uncertain' });
        if (result.status !== 'sent')
          throw new TenantRouteError(409, { error: 'pendency_already_resolved' });
        return {
          id: params.pendencyId,
          status: 'RESOLVED',
          decision: body.decision,
          messageId: result.messageId,
          idempotent: result.idempotent,
        };
      },
    }),
  );

  app.post(
    '/api/waiting-customers/:pendencyId/answer',
    tenantRoute({
      params: pendencyParams,
      body: answerSchema,
      invalid: 'invalid_waiting_answer',
      handle: async ({ request, actor, params, body }) => {
        if (!sender) throw new TenantRouteError(503, { error: 'whatsapp_sender_unavailable' });
        const result = await sendWaitingCustomerAnswer({
          database,
          sender,
          actor,
          pendencyId: params.pendencyId,
          kind: 'ANSWER',
          message: body.message,
          saveToAssistant: body.saveToAssistant ?? false,
          correlationId: request.id,
        });
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'pendency_not_found' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'pendency_already_resolved' });
        if (result.status === 'busy')
          throw new TenantRouteError(409, { error: 'conversation_busy' });
        if (result.status === 'invalid')
          throw new TenantRouteError(400, { error: 'invalid_waiting_answer' });
        if (result.status === 'failed')
          throw new TenantRouteError(502, { error: 'waiting_message_failed' });
        if (result.status === 'uncertain')
          throw new TenantRouteError(502, { error: 'waiting_message_uncertain' });
        if (result.status !== 'sent')
          throw new TenantRouteError(409, { error: 'pendency_already_resolved' });
        return {
          id: params.pendencyId,
          status: 'RESOLVED',
          messageId: result.messageId,
          savedToAssistant: result.savedToAssistant,
          idempotent: result.idempotent,
        };
      },
    }),
  );
}
