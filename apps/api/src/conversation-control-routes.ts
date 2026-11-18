import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createDatabase } from '@pulso/database';
import { createTenantRoute, type TenantActor } from './tenant-route.js';

/**
 * Estado de controle das conversas para a tela Conversas (#385).
 *
 * Só leitura e sempre restrito ao tenant do ator: devolve, por conversa, quem
 * está atendendo, o horário da última ação humana e a Pendência de Handoff
 * aberta, se houver. O painel usa `controlUpdatedAt` para a contagem até a IA
 * voltar; nenhuma regra de Handoff é decidida aqui.
 */
export function registerConversationControlRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
) {
  const tenantRoute = createTenantRoute({ resolveActor });

  app.get(
    '/api/conversations/control',
    tenantRoute({
      handle: ({ actor }) =>
        database.listConversationControl(actor.authSubject, actor.tenant.id, actor.scope),
    }),
  );
}
