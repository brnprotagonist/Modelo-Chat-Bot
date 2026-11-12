import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createDatabase, InvalidConversationCursorError } from '@pulso/database';
import type { WhatsAppTextSender } from './sales/contracts.js';
import type { MediaExternalAdapters } from './media.js';
import { sendHumanMessage } from './whatsapp/outbound.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

type SalesWorkerControl = {
  wake(delayMs?: number): void;
  scheduleHandoffSweep(conversationId: string): void;
};

const messagePageQuery = z.object({ before: z.string().min(1).max(512).optional() }).strict();
const humanMessageSchema = z
  .object({
    body: z.string().trim().min(1).max(4096),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

export function registerConversationRoutes(
  app: FastifyInstance,
  input: {
    database: ReturnType<typeof createDatabase>;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
    sender: WhatsAppTextSender | undefined;
    salesWorker: SalesWorkerControl | null;
    mediaAdapters: Pick<MediaExternalAdapters, 'readRawMedia'> | undefined;
    burstWindowMs: number;
  },
) {
  const tenantRoute = createTenantRoute({ resolveActor: input.resolveActor });

  app.get(
    '/api/conversations',
    tenantRoute({
      handle: ({ actor }) =>
        input.database.listConversations(actor.user.id, actor.tenant.id, actor.scope),
    }),
  );
  app.get(
    '/api/action-center',
    tenantRoute({
      handle: ({ actor }) =>
        input.database.listActionCenter(actor.user.id, actor.tenant.id, actor.scope),
    }),
  );
  app.get(
    '/api/conversations/:conversationId',
    tenantRoute({
      handle: async ({ actor, params }) => {
        const conversation = await input.database.getConversation(
          actor.user.id,
          actor.tenant.id,
          (params as { conversationId: string }).conversationId,
          actor.scope,
        );
        if (!conversation) throw new TenantRouteError(404, { error: 'conversation_not_found' });
        return conversation;
      },
    }),
  );
  app.get(
    '/api/conversations/:conversationId/messages',
    tenantRoute({
      params: z.object({ conversationId: z.string().uuid() }).strict(),
      query: messagePageQuery,
      invalid: 'invalid_conversation_history_request',
      handle: async ({ actor, params, query }) => {
        try {
          const page = await input.database.getConversationMessages(
            actor.user.id,
            actor.tenant.id,
            params.conversationId,
            query.before ?? null,
            actor.scope,
          );
          if (!page) throw new TenantRouteError(404, { error: 'conversation_not_found' });
          return { conversationId: params.conversationId, ...page };
        } catch (cause) {
          if (cause instanceof InvalidConversationCursorError)
            throw new TenantRouteError(400, { error: 'invalid_conversation_history_cursor' });
          throw cause;
        }
      },
    }),
  );
  app.get(
    '/api/conversations/:conversationId/media/:mediaId',
    tenantRoute({
      handle: async ({ request, reply, actor, params }) => {
        const { conversationId, mediaId } = params as {
          conversationId: string;
          mediaId: string;
        };
        const media = await input.database.getConversationMedia(
          actor.user.id,
          actor.tenant.id,
          conversationId,
          mediaId,
          actor.scope,
        );
        if (!media) throw new TenantRouteError(404, { error: 'media_not_found' });
        const readRawMedia = input.mediaAdapters?.readRawMedia;
        if (!readRawMedia) throw new TenantRouteError(503, { error: 'media_unavailable' });

        let raw;
        try {
          raw = await readRawMedia({
            tenantId: actor.tenant.id,
            key: media.storageKey,
          });
        } catch {
          request.log.error({ mediaId }, 'stored media read failed');
          throw new TenantRouteError(502, { error: 'media_unavailable' });
        }
        const filename = media.filename?.replace(/[\r\n]/g, ' ').trim() || `media-${media.id}`;
        const encodedFilename = encodeURIComponent(filename).replace(
          /['()*]/g,
          (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
        );
        reply.header('Cache-Control', 'private, no-store');
        reply.header('Content-Type', media.mimeType || 'application/octet-stream');
        reply.header('Content-Disposition', `inline; filename*=UTF-8''${encodedFilename}`);
        if (raw.contentLength !== null) reply.header('Content-Length', String(raw.contentLength));
        return reply.send(Readable.from(raw.body));
      },
    }),
  );
  app.post(
    '/api/conversations/:conversationId/takeover',
    tenantRoute({
      handle: async ({ request, actor, params }) => {
        const conversationId = (params as { conversationId: string }).conversationId;
        const result = await input.database.takeoverConversation(
          actor.user.id,
          actor.tenant.id,
          conversationId,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'conversation_not_found' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'conversation_busy' });
        input.salesWorker?.scheduleHandoffSweep(conversationId);
        return result;
      },
    }),
  );
  app.post(
    '/api/conversations/:conversationId/return-to-ai',
    tenantRoute({
      handle: async ({ request, actor, params }) => {
        const conversationId = (params as { conversationId: string }).conversationId;
        const result = await input.database.returnConversationToAI(
          actor.user.id,
          actor.tenant.id,
          conversationId,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'conversation_not_found' });
        if (result.status === 'closed_won')
          throw new TenantRouteError(409, { error: 'won_conversation_is_human_only' });
        if (result.status === 'closed_lost')
          throw new TenantRouteError(409, {
            error: 'lost_opportunity_requires_new_opportunity',
          });
        input.salesWorker?.wake(input.burstWindowMs + 50);
        return result;
      },
    }),
  );
  app.post(
    '/api/conversations/:conversationId/messages',
    tenantRoute({
      body: humanMessageSchema,
      invalid: 'invalid_message',
      handle: async ({ reply, actor, params, body }) => {
        if (!input.sender)
          throw new TenantRouteError(503, { error: 'whatsapp_sender_unavailable' });
        const conversationId = (params as { conversationId: string }).conversationId;
        const result = await sendHumanMessage({
          database: input.database,
          sender: input.sender,
          authSubject: actor.user.id,
          tenantId: actor.tenant.id,
          conversationId,
          idempotencyKey: body.idempotencyKey,
          body: body.body,
          scope: actor.scope,
          onSent: () => input.salesWorker?.scheduleHandoffSweep(conversationId),
        });
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'conversation_not_found' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'conversation_not_human_owned' });
        if (result.status === 'idempotency_conflict')
          throw new TenantRouteError(409, { error: 'message_idempotency_conflict' });
        if (result.status === 'uncertain_attempt')
          throw new TenantRouteError(409, { error: 'message_send_uncertain' });
        if (result.status === 'duplicate')
          return reply.code(200).send({ messageId: result.messageId, duplicate: true });
        if (result.status === 'sent') return reply.code(201).send({ messageId: result.messageId });
        if (result.status === 'failed')
          throw new TenantRouteError(result.failure === 'retryable' ? 503 : 502, {
            error: 'message_send_failed',
          });
        throw new TenantRouteError(502, { error: 'message_send_uncertain' });
      },
    }),
  );
}
