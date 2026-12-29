import type { PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import { readMembershipAccess, type TenantTransaction } from './tenant-transaction.js';

/** Funil fixo do sistema: sete Etapas de percurso e uma fora dele. */
export const CONTACT_STAGES = [
  'Novo',
  'Em atendimento',
  'Aguardando orçamento',
  'Orçamento enviado',
  'Aguardando pagamento',
  'Comprovante enviado',
  'Comprou',
  'Sem interesse',
] as const;
export type ContactStage = (typeof CONTACT_STAGES)[number];

const contactStages = new Set<string>(CONTACT_STAGES);

export function isContactStage(value: string): value is ContactStage {
  return contactStages.has(value);
}

export class ContactStagePermissionError extends Error {}
export class ContactStageValidationError extends Error {}
export class ContactStageNotFoundError extends Error {}

/**
 * O cliente que já comprou pediu um orçamento novo: o card sai de `Comprou` e
 * percorre o funil de novo. A venda anterior continua ganha na oportunidade
 * dela. Agradecer, perguntar ou remarcar não passa por aqui e mantém `Comprou`.
 */
export async function reopenPurchasedContactForQuote(
  c: PoolClient,
  tenantId: string,
  contactId: string,
): Promise<void> {
  await c.query(
    `UPDATE contacts SET stage = 'Aguardando orçamento', updated_at = now()
     WHERE tenant_id = $1 AND id = $2 AND stage = 'Comprou'`,
    [tenantId, contactId],
  );
}

type StageActor = { authSubject: string; tenantId: string; scope: ActorScope };

export function createContactStageStore(transactions: TenantTransaction) {
  async function readAccess(c: PoolClient, actor: StageActor) {
    const access = await readMembershipAccess(c, actor);
    if (!access) throw new ContactStagePermissionError();
    return access;
  }

  async function update(
    c: PoolClient,
    tenantId: string,
    contactId: string,
    stage: ContactStage,
  ): Promise<ContactStage | null> {
    const result = await c.query<{ stage: ContactStage }>(
      `UPDATE contacts SET stage = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING stage`,
      [tenantId, contactId, stage],
    );
    return result.rows[0]?.stage ?? null;
  }

  /**
   * Movimento automático da IA. A fala do modelo nunca tira o contato de
   * `Comprou`: um reagendamento depois da venda não desfaz a venda (jornada
   * real de 01/12/2026, #14). Só uma pessoa autorizada ou um pedido de
   * orçamento novo tiram (`reopenPurchasedContactForQuote`).
   */
  async function updateForAi(
    c: PoolClient,
    tenantId: string,
    contactId: string,
    stage: ContactStage,
  ): Promise<ContactStage | null> {
    const result = await c.query<{ stage: ContactStage }>(
      `UPDATE contacts SET stage = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND stage <> 'Comprou'
       RETURNING stage`,
      [tenantId, contactId, stage],
    );
    const moved = result.rows[0]?.stage;
    if (moved) return moved;
    const current = await c.query<{ stage: ContactStage }>(
      'SELECT stage FROM contacts WHERE tenant_id = $1 AND id = $2',
      [tenantId, contactId],
    );
    return current.rows[0]?.stage ?? null;
  }

  async function audit(
    c: PoolClient,
    tenantId: string,
    authSubject: string,
    action: string,
    contactId: string,
  ) {
    await c.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
       VALUES ($1, $2, $3, 'CONTACT', $4)`,
      [tenantId, authSubject, action, contactId],
    );
  }

  function validate(stage: ContactStage) {
    if (!isContactStage(stage)) throw new ContactStageValidationError('invalid_stage');
  }

  return {
    async getContactStage(
      authSubject: string,
      tenantId: string,
      contactId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<ContactStage | null> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (c) => {
        await readAccess(c, actor);
        const result = await c.query<{ stage: ContactStage }>(
          'SELECT stage FROM contacts WHERE tenant_id = $1 AND id = $2',
          [tenantId, contactId],
        );
        return result.rows[0]?.stage ?? null;
      });
    },

    /** Ação humana de painel; Comprou só sai pela confirmação de pagamento. */
    async moveContactStage(
      authSubject: string,
      tenantId: string,
      contactId: string,
      stage: ContactStage,
      scope: ActorScope = 'TENANT',
    ): Promise<ContactStage> {
      validate(stage);
      if (stage === 'Comprou')
        throw new ContactStageValidationError('contact_purchase_requires_confirmation');
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (c) => {
        const access = await readAccess(c, actor);
        const allowed =
          access.tenantActive &&
          (access.role === 'OWNER' ||
            access.role === 'PLATFORM_ADMIN' ||
            access.permissions.includes('ASSUMIR_CHAT'));
        if (!allowed) throw new ContactStagePermissionError();
        const moved = await update(c, tenantId, contactId, stage);
        if (!moved) throw new ContactStageNotFoundError();
        await audit(c, tenantId, authSubject, 'CONTACT_STAGE_MOVED', contactId);
        return moved;
      });
    },

    /** A IA move a Etapa sozinha, nunca para Comprou nem para fora dela. */
    async moveContactStageForAI(
      tenantId: string,
      contactId: string,
      stage: ContactStage,
    ): Promise<ContactStage | null> {
      validate(stage);
      if (stage === 'Comprou') throw new ContactStageValidationError('ai_cannot_confirm_purchase');
      return transactions.asWorker('sales', tenantId, (c) =>
        updateForAi(c, tenantId, contactId, stage),
      );
    },

    /** Único caminho para Comprou: botão Confirmar pagamento, com autorização. */
    async confirmContactPurchase(
      authSubject: string,
      tenantId: string,
      contactId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<ContactStage> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (c) => {
        const access = await readAccess(c, actor);
        const allowed =
          access.tenantActive &&
          (access.role === 'OWNER' ||
            access.role === 'PLATFORM_ADMIN' ||
            access.permissions.includes('APROVAR_PAGAMENTOS'));
        if (!allowed) throw new ContactStagePermissionError();
        const moved = await update(c, tenantId, contactId, 'Comprou');
        if (!moved) throw new ContactStageNotFoundError();
        await audit(c, tenantId, authSubject, 'CONTACT_PURCHASE_CONFIRMED', contactId);
        return moved;
      });
    },
  };
}
