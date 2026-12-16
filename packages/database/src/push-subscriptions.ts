import type { PoolClient } from 'pg';
import type { PushRecipient } from './notifications.js';
import type { ActorScope } from './principal.js';
import { hasPermission, type TenantTransaction } from './tenant-transaction.js';

/** Permissão que define quem atende clientes e pode receber o aviso no celular. */
export const PUSH_ATTEND_PERMISSION = 'ASSUMIR_CHAT' as const;

export type PushSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
};

export type PushSubscriptionView = {
  endpoint: string;
  createdAt: string;
  lastSuccessAt: string | null;
};

export class PushSubscriptionForbiddenError extends Error {
  constructor() {
    super('push subscription requires an attend-permission member');
    this.name = 'PushSubscriptionForbiddenError';
  }
}

async function assertCanAttend(client: PoolClient, authSubject: string, tenantId: string) {
  const allowed = await hasPermission(
    client,
    { authSubject, tenantId, scope: 'TENANT' },
    PUSH_ATTEND_PERMISSION,
  );
  if (!allowed) throw new PushSubscriptionForbiddenError();
}

/**
 * Inscrições de Web Push por integrante e aparelho (issue #464).
 *
 * A RLS repete a regra: o integrante só alcança as próprias linhas e só
 * enquanto tiver permissão de atender. O worker de notificações é o único que
 * lê a tabela inteira, sempre limitado ao tenant da Pendência.
 */
export function createPushSubscriptionStore(transactions: TenantTransaction) {
  async function asMember<T>(
    authSubject: string,
    tenantId: string,
    scope: ActorScope,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    if (scope !== 'TENANT') throw new PushSubscriptionForbiddenError();
    return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
      await assertCanAttend(client, authSubject, tenantId);
      return fn(client);
    });
  }

  return {
    /** Upsert pelo endpoint: reinstalar o app renova as chaves sem duplicar. */
    subscribePush(
      authSubject: string,
      tenantId: string,
      input: PushSubscriptionInput,
      scope: ActorScope = 'TENANT',
    ): Promise<PushSubscriptionView> {
      return asMember(authSubject, tenantId, scope, async (client) => {
        const result = await client.query<{
          endpoint: string;
          created_at: Date;
          last_success_at: Date | null;
        }>(
          `INSERT INTO push_subscriptions (tenant_id, auth_subject, endpoint, p256dh, auth, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (endpoint) DO UPDATE SET
             tenant_id = EXCLUDED.tenant_id,
             auth_subject = EXCLUDED.auth_subject,
             p256dh = EXCLUDED.p256dh,
             auth = EXCLUDED.auth,
             user_agent = EXCLUDED.user_agent
           WHERE push_subscriptions.tenant_id = EXCLUDED.tenant_id
             AND push_subscriptions.auth_subject = EXCLUDED.auth_subject
           RETURNING endpoint, created_at, last_success_at`,
          [
            tenantId,
            authSubject,
            input.endpoint,
            input.p256dh,
            input.auth,
            input.userAgent ?? null,
          ],
        );
        const row = result.rows[0];
        // Endpoint de outro integrante/tenant: a cláusula WHERE acima não deixa
        // sobrescrever; a resposta não revela de quem é.
        if (!row) throw new PushSubscriptionForbiddenError();
        return {
          endpoint: row.endpoint,
          createdAt: row.created_at.toISOString(),
          lastSuccessAt: row.last_success_at?.toISOString() ?? null,
        };
      });
    },

    /**
     * Os aparelhos do próprio integrante (#516). O push de teste nunca alcança
     * o aparelho de outra pessoa nem o de outra empresa: a consulta é a linha
     * do integrante, e a RLS repete a regra.
     */
    async listOwnPushSubscriptions(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<PushRecipient[]> {
      return asMember(authSubject, tenantId, scope, async (client) => {
        const result = await client.query<PushRecipient>(
          `SELECT id, endpoint, p256dh, auth
           FROM push_subscriptions
           WHERE tenant_id = $1 AND auth_subject = $2
           ORDER BY created_at`,
          [tenantId, authSubject],
        );
        return result.rows;
      });
    },

    async unsubscribePush(
      authSubject: string,
      tenantId: string,
      endpoint: string,
      scope: ActorScope = 'TENANT',
    ): Promise<{ removed: boolean }> {
      return asMember(authSubject, tenantId, scope, async (client) => {
        const result = await client.query(
          `DELETE FROM push_subscriptions
           WHERE tenant_id = $1 AND auth_subject = $2 AND endpoint = $3`,
          [tenantId, authSubject, endpoint],
        );
        return { removed: (result.rowCount ?? 0) > 0 };
      });
    },

    /** O serviço de push confirmou a entrega: renova o lastro da inscrição. */
    async markPushSubscriptionDelivered(id: string): Promise<void> {
      await transactions.asWorker('notifications', null, async (client) => {
        await client.query(`UPDATE push_subscriptions SET last_success_at = now() WHERE id = $1`, [
          id,
        ]);
      });
    },

    /** 404/410 do serviço de push: o aparelho não existe mais, remove a inscrição. */
    async removeExpiredPushSubscription(id: string): Promise<void> {
      await transactions.asWorker('notifications', null, async (client) => {
        await client.query(`DELETE FROM push_subscriptions WHERE id = $1`, [id]);
      });
    },
  };
}
