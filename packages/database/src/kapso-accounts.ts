import type { Pool, PoolClient } from 'pg';
import { OWNER_NUMBER_SWAP_REASON } from './kapso-connection.js';
import { isOwner, createTenantTransaction } from './tenant-transaction.js';
import { setTenantPrincipal, type ActorScope } from './principal.js';

/** Ação de auditoria da troca de número pelo dono. */
export const WHATSAPP_NUMBER_DISCONNECTED_ACTION = 'WHATSAPP_NUMBER_DISCONNECTED';

export type KapsoAccountStatus = 'available' | 'in_use' | 'disabled';

export type KapsoAccountSummary = {
  id: string;
  label: string;
  status: KapsoAccountStatus;
  apiKeyLast4: string;
  tenantId: string | null;
  tenantName: string | null;
  phoneNumberId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Registro interno: contém o material cifrado para a chamada à Kapso. */
export type KapsoAccountSecret = {
  id: string;
  label: string;
  status: KapsoAccountStatus;
  tenantId: string | null;
  phoneNumberId: string | null;
  apiKeyCiphertext: string;
  apiKeyLast4: string;
  webhookSecretCiphertext: string;
  kapsoProjectId: string | null;
  kapsoWebhookId: string | null;
  kapsoCustomerId: string | null;
};

/**
 * Reserva da primeira conexão: lock por empresa enquanto o cliente Kapso é
 * criado. `customerId` já vem preenchido quando outra requisição venceu.
 */
export type KapsoCustomerCreation = {
  account: KapsoAccountSecret;
  customerId: string | null;
  /** Grava o cliente e encerra a transação; o vínculo persistido vence. */
  complete(customerId: string): Promise<string | null>;
  /** Encerra a transação sem gravar (rollback). Idempotente. */
  release(): Promise<void>;
};

export type CreateKapsoAccountInput = {
  label: string;
  apiKeyCiphertext: string;
  apiKeyLast4: string;
  webhookSecretCiphertext: string;
  kapsoProjectId: string | null;
  kapsoWebhookId: string | null;
};

type KapsoAccountRow = {
  id: string;
  label: string;
  status: KapsoAccountStatus;
  api_key_last4: string;
  tenant_id: string | null;
  tenant_name: string | null;
  phone_number_id: string | null;
  created_at: Date;
  updated_at: Date;
};

type KapsoAccountSecretRow = {
  id: string;
  label: string;
  status: KapsoAccountStatus;
  tenant_id: string | null;
  phone_number_id: string | null;
  api_key_ciphertext: string;
  api_key_last4: string;
  webhook_secret_ciphertext: string;
  kapso_project_id: string | null;
  kapso_webhook_id: string | null;
  kapso_customer_id: string | null;
};

const summaryProjection = `
  kapso_accounts.id,
  kapso_accounts.label,
  kapso_accounts.status,
  kapso_accounts.api_key_last4,
  kapso_accounts.tenant_id,
  tenants.name AS tenant_name,
  kapso_accounts.phone_number_id,
  kapso_accounts.created_at,
  kapso_accounts.updated_at`;

const summaryJoins = `
  LEFT JOIN tenants ON tenants.id = kapso_accounts.tenant_id`;

const secretProjection = `
  kapso_accounts.id,
  kapso_accounts.label,
  kapso_accounts.status,
  kapso_accounts.tenant_id,
  kapso_accounts.phone_number_id,
  kapso_accounts.api_key_ciphertext,
  kapso_accounts.api_key_last4,
  kapso_accounts.webhook_secret_ciphertext,
  kapso_accounts.kapso_project_id,
  kapso_accounts.kapso_webhook_id,
  kapso_accounts.kapso_customer_id`;

function mapSummary(row: KapsoAccountRow): KapsoAccountSummary {
  return {
    id: row.id,
    label: row.label,
    status: row.status,
    apiKeyLast4: row.api_key_last4,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    phoneNumberId: row.phone_number_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSecret(row: KapsoAccountSecretRow): KapsoAccountSecret {
  return {
    id: row.id,
    label: row.label,
    status: row.status,
    tenantId: row.tenant_id,
    phoneNumberId: row.phone_number_id,
    apiKeyCiphertext: row.api_key_ciphertext,
    apiKeyLast4: row.api_key_last4,
    webhookSecretCiphertext: row.webhook_secret_ciphertext,
    kapsoProjectId: row.kapso_project_id,
    kapsoWebhookId: row.kapso_webhook_id,
    kapsoCustomerId: row.kapso_customer_id,
  };
}

export function createKapsoAccountStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  async function asPlatformAdmin<T>(
    authSubject: string,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T | null> {
    return transactions.asPulsoOperator(authSubject, async (client) => {
      const allowed = await client.query<{ allowed: boolean }>(
        `SELECT app_is_platform_admin() AS allowed`,
      );
      if (allowed.rows[0]?.allowed !== true) return null;
      return fn(client);
    });
  }

  function tenantActor(authSubject: string, tenantId: string, scope: ActorScope) {
    return { authSubject, tenantId, scope };
  }

  async function readTenantSecret(
    client: PoolClient,
    tenantId: string,
    lock: boolean,
  ): Promise<KapsoAccountSecret | null> {
    const result = await client.query<KapsoAccountSecretRow>(
      `SELECT ${secretProjection}
       FROM kapso_accounts
       WHERE tenant_id = $1 AND status = 'in_use'
       ${lock ? 'FOR UPDATE' : ''}
       LIMIT 1`,
      [tenantId],
    );
    return result.rows[0] ? mapSecret(result.rows[0]) : null;
  }

  return {
    async createKapsoAccount(
      authSubject: string,
      input: CreateKapsoAccountInput,
    ): Promise<KapsoAccountSummary | null> {
      return asPlatformAdmin(authSubject, async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO kapso_accounts (
             label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
             kapso_project_id, kapso_webhook_id, created_by_auth_subject
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            input.label,
            input.apiKeyCiphertext,
            input.apiKeyLast4,
            input.webhookSecretCiphertext,
            input.kapsoProjectId,
            input.kapsoWebhookId,
            authSubject,
          ],
        );
        const id = inserted.rows[0]!.id;
        const result = await client.query<KapsoAccountRow>(
          `SELECT ${summaryProjection}
           FROM kapso_accounts
           ${summaryJoins}
           WHERE kapso_accounts.id = $1`,
          [id],
        );
        return mapSummary(result.rows[0]!);
      });
    },

    async listKapsoAccounts(authSubject: string): Promise<KapsoAccountSummary[] | null> {
      return asPlatformAdmin(authSubject, async (client) => {
        const result = await client.query<KapsoAccountRow>(
          `SELECT ${summaryProjection}
           FROM kapso_accounts
           ${summaryJoins}
           ORDER BY kapso_accounts.created_at, kapso_accounts.id`,
        );
        return result.rows.map(mapSummary);
      });
    },

    async getKapsoAccountSecret(
      authSubject: string,
      accountId: string,
    ): Promise<KapsoAccountSecret | null> {
      return asPlatformAdmin(authSubject, async (client) => {
        const result = await client.query<KapsoAccountSecretRow>(
          `SELECT ${secretProjection}
           FROM kapso_accounts
           WHERE id = $1`,
          [accountId],
        );
        return result.rows[0] ? mapSecret(result.rows[0]) : null;
      });
    },

    async reserveKapsoAccount(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      { status: 'ok'; account: KapsoAccountSecret } | { status: 'forbidden' | 'unavailable' }
    > {
      const actor = tenantActor(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'forbidden' as const };
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        // Serializa pedidos da mesma empresa para que ambos recebam a mesma
        // conta; empresas diferentes disputam a linha com SKIP LOCKED.
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('kapso_account_reserve'), hashtext($1))`,
          [tenantId],
        );

        const existing = await readTenantSecret(client, tenantId, true);
        if (existing) return { status: 'ok' as const, account: existing };

        const candidate = await client.query<KapsoAccountSecretRow>(
          `SELECT ${secretProjection}
           FROM kapso_accounts
           WHERE status = 'available'
           ORDER BY created_at, id
           LIMIT 1
           FOR UPDATE SKIP LOCKED`,
        );
        const available = candidate.rows[0];
        if (!available) return { status: 'unavailable' as const };

        await client.query(
          `UPDATE kapso_accounts
           SET status = 'in_use', tenant_id = $2, reserved_at = now(),
               released_at = NULL, updated_at = now()
           WHERE id = $1 AND status = 'available'`,
          [available.id, tenantId],
        );
        return {
          status: 'ok' as const,
          account: {
            ...mapSecret(available),
            status: 'in_use',
            tenantId,
          },
        };
      });
    },

    /**
     * Serializa a primeira conexão da empresa numa transação por tenant. A
     * segunda requisição espera o lock e relê o vínculo para reutilizar o
     * cliente criado pela primeira; o lock dura só a criação do cliente.
     */
    async beginKapsoCustomerCreation(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      { status: 'ok'; creation: KapsoCustomerCreation } | { status: 'forbidden' | 'unavailable' }
    > {
      const actor = tenantActor(authSubject, tenantId, scope);
      const client = await pool.connect();
      let finished = false;
      const finish = async (commit: boolean) => {
        if (finished) return;
        finished = true;
        try {
          await client.query(commit ? 'COMMIT' : 'ROLLBACK');
        } catch (error) {
          try {
            await client.query('ROLLBACK');
          } catch {
            // A conexão já saiu da transação.
          }
          client.release(error instanceof Error ? error : new Error('kapso finish failed'));
          throw error;
        }
        client.release();
      };

      try {
        await client.query('BEGIN');
        await setTenantPrincipal(client, authSubject, tenantId, scope);
        if (!(await isOwner(client, actor))) {
          await finish(false);
          return { status: 'forbidden' as const };
        }
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('kapso_customer_create'), hashtext($1))`,
          [tenantId],
        );
        const account = await readTenantSecret(client, tenantId, false);
        if (!account) {
          await finish(false);
          return { status: 'unavailable' as const };
        }
        return {
          status: 'ok' as const,
          creation: {
            account,
            customerId: account.kapsoCustomerId,
            async complete(customerId) {
              if (finished) return null;
              try {
                const updated = await client.query<{ kapso_customer_id: string | null }>(
                  `UPDATE kapso_accounts
                   SET kapso_customer_id = COALESCE(kapso_customer_id, $3), updated_at = now()
                   WHERE id = $1 AND tenant_id = $2 AND status = 'in_use'
                   RETURNING kapso_customer_id`,
                  [account.id, tenantId, customerId],
                );
                await finish(true);
                return updated.rows[0]?.kapso_customer_id ?? null;
              } catch (error) {
                await finish(false);
                throw error;
              }
            },
            release: () => finish(false),
          },
        };
      } catch (error) {
        await finish(false);
        throw error;
      }
    },

    /**
     * Resolve a conta pelo `project.id` do webhook de projeto. Roda antes de
     * validar a assinatura; devolve o segredo da conta que recebeu o evento.
     */
    async getKapsoAccountByProjectId(projectId: string): Promise<KapsoAccountSecret | null> {
      return transactions.asWorker('onboarding', null, async (client) => {
        const result = await client.query<KapsoAccountSecretRow>(
          `SELECT ${secretProjection}
           FROM kapso_accounts
           WHERE kapso_project_id = $1
           LIMIT 1`,
          [projectId],
        );
        return result.rows[0] ? mapSecret(result.rows[0]) : null;
      });
    },

    /**
     * Guarda o cliente Kapso criado para a conta reservada. Chamadas
     * repetidas mantêm o primeiro cliente; a liberação limpa o vínculo.
     */
    async saveKapsoCustomer(
      authSubject: string,
      tenantId: string,
      accountId: string,
      customerId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<string | null> {
      const actor = tenantActor(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return null;
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        const updated = await client.query<{ kapso_customer_id: string | null }>(
          `UPDATE kapso_accounts
           SET kapso_customer_id = COALESCE(kapso_customer_id, $3), updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = 'in_use'
           RETURNING kapso_customer_id`,
          [accountId, tenantId, customerId],
        );
        return updated.rows[0]?.kapso_customer_id ?? null;
      });
    },

    /** Leitura do vínculo da própria empresa, sem expor segredo. */
    async getTenantKapsoAccount(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<KapsoAccountSummary | null> {
      const actor = tenantActor(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        const result = await client.query<KapsoAccountRow>(
          `SELECT ${summaryProjection}
           FROM kapso_accounts
           ${summaryJoins}
           WHERE kapso_accounts.tenant_id = $1
             AND kapso_accounts.status = 'in_use'`,
          [tenantId],
        );
        return result.rows[0] ? mapSummary(result.rows[0]) : null;
      });
    },

    /** Registro interno do vínculo para a liberação (cancelamento). */
    async readKapsoAccountForTenant(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<KapsoAccountSecret | null> {
      const actor = tenantActor(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return null;
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        return readTenantSecret(client, tenantId, false);
      });
    },

    /**
     * Devolve a conta da empresa para a reserva. `phoneNumberId` quando
     * informado impede liberar uma conta diferente da que foi desconectada.
     */
    async releaseKapsoAccountForTenant(
      authSubject: string,
      tenantId: string,
      phoneNumberId: string | null = null,
      scope: ActorScope = 'TENANT',
    ): Promise<'released' | 'not_found' | 'conflict'> {
      const actor = tenantActor(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return 'not_found' as const;
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        const released = await client.query<{ id: string }>(
          `UPDATE kapso_accounts
           SET status = 'available', tenant_id = NULL, phone_number_id = NULL,
               kapso_customer_id = NULL, released_at = now(), updated_at = now()
           WHERE tenant_id = $1
             AND status = 'in_use'
             AND ($2::text IS NULL OR phone_number_id = $2)
           RETURNING id`,
          [tenantId, phoneNumberId],
        );
        if (released.rowCount === 1) {
          await client.query(
            `UPDATE whatsapp_integrations
             SET kapso_account_id = NULL, disconnected_at = now()
             WHERE tenant_id = $1 AND kapso_account_id = $2`,
            [tenantId, released.rows[0]!.id],
          );
          return 'released' as const;
        }
        const current = await readTenantSecret(client, tenantId, false);
        return current ? ('conflict' as const) : ('not_found' as const);
      });
    },

    /**
     * Troca de número pelo dono (#407). A Conta continua `in_use` com a
     * empresa e o cliente Kapso; só o número sai do vínculo. O número antigo
     * fica marcado como trocado e libera o índice único da conta para o novo.
     */
    async disconnectKapsoNumberForTenant(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<'disconnected' | 'already_disconnected' | 'not_found'> {
      const actor = tenantActor(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return 'not_found' as const;
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        const account = await readTenantSecret(client, tenantId, true);
        if (!account) return 'not_found' as const;
        const phoneNumberId = account.phoneNumberId;
        if (!phoneNumberId) return 'already_disconnected' as const;

        await client.query(
          `UPDATE kapso_accounts
           SET phone_number_id = NULL, updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = 'in_use'`,
          [account.id, tenantId],
        );
        await client.query(
          `UPDATE whatsapp_integrations
           SET kapso_account_id = NULL,
               disconnected_at = now(),
               health_status = 'disconnected',
               health_reason_code = $3,
               health_source_event = $3
           WHERE tenant_id = $1 AND phone_number_id = $2`,
          [tenantId, phoneNumberId, OWNER_NUMBER_SWAP_REASON],
        );
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
           VALUES ($1, $2, $3, 'TENANT', $1)`,
          [tenantId, authSubject, WHATSAPP_NUMBER_DISCONNECTED_ACTION],
        );
        return 'disconnected' as const;
      });
    },

    async releaseKapsoAccount(
      authSubject: string,
      accountId: string,
    ): Promise<'released' | 'not_found' | 'conflict'> {
      const result = await asPlatformAdmin(authSubject, async (client) => {
        const current = await client.query<{
          tenant_id: string | null;
          status: KapsoAccountStatus;
        }>(`SELECT tenant_id, status FROM kapso_accounts WHERE id = $1 FOR UPDATE`, [accountId]);
        const account = current.rows[0];
        if (!account) return 'not_found' as const;
        if (account.status !== 'in_use' || account.tenant_id === null) {
          return 'conflict' as const;
        }
        await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [account.tenant_id]);
        await client.query(
          `UPDATE kapso_accounts
           SET status = 'available', tenant_id = NULL, phone_number_id = NULL,
               kapso_customer_id = NULL, released_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'in_use'`,
          [accountId],
        );
        await client.query(
          `UPDATE whatsapp_integrations
           SET kapso_account_id = NULL, disconnected_at = now()
           WHERE tenant_id = $1 AND kapso_account_id = $2`,
          [account.tenant_id, accountId],
        );
        return 'released' as const;
      });
      return result ?? 'not_found';
    },

    async disableKapsoAccount(
      authSubject: string,
      accountId: string,
    ): Promise<'disabled' | 'not_found' | 'in_use'> {
      const result = await asPlatformAdmin(authSubject, async (client) => {
        const disabled = await client.query<{ id: string }>(
          `UPDATE kapso_accounts
           SET status = 'disabled', updated_at = now()
           WHERE id = $1 AND status = 'available'
           RETURNING id`,
          [accountId],
        );
        if (disabled.rowCount === 1) return 'disabled' as const;
        const existing = await client.query<{ status: KapsoAccountStatus }>(
          `SELECT status FROM kapso_accounts WHERE id = $1`,
          [accountId],
        );
        const status = existing.rows[0]?.status;
        return status === 'in_use' ? ('in_use' as const) : ('not_found' as const);
      });
      return result ?? 'not_found';
    },
  };
}

export type KapsoAccountStore = ReturnType<typeof createKapsoAccountStore>;
