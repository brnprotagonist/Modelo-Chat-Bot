import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createDatabase, InvalidConversationCursorError } from '@pulso/database';
import type { MediaExternalAdapters } from './media.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const messagePageQuery = z.object({ before: z.string().min(1).max(512).optional() }).strict();

export function registerConversationRoutes(
  app: FastifyInstance,
  input: {
    database: ReturnType<typeof createDatabase>;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
    mediaAdapters: Pick<MediaExternalAdapters, 'readRawMedia'> | undefined;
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
}
