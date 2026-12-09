import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import type { contactStageForDecision } from './decision.js';
import type { SalesRound } from './round.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Move a Etapa do contato e aplica a automação de CRM da decisão aceita.
 *
 * Roda depois do envio: nenhuma das duas muda a resposta ao cliente, e o CRM
 * trava a conversa antes da oportunidade, na ordem inversa do pedido de
 * orçamento. Uma falha fica no log; o evento de CRM continua PENDING para a
 * recuperação do painel.
 */
export async function applyStageAndCrmAfterReply(input: {
  database: Pick<Database, 'moveContactStageForAI' | 'applyCrmAutomation'>;
  job: ClaimedSalesJob;
  round: SalesRound;
  stage: ReturnType<typeof contactStageForDecision>;
  crmEnabled: boolean;
  logBindings: Record<string, unknown>;
  logger: { warn(bindings: Record<string, unknown>, message?: string): void } | undefined;
}): Promise<void> {
  const { database, job, logger } = input;
  if (input.stage) {
    try {
      const data = await input.round.data();
      await database.moveContactStageForAI(job.tenantId, data.contact.id, input.stage);
    } catch (error) {
      logger?.warn(
        {
          event: 'contact_stage_pending',
          ...input.logBindings,
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'contact stage not moved; the next turn moves it again',
      );
    }
  }
  if (!input.crmEnabled) return;
  try {
    await database.applyCrmAutomation(job);
  } catch {
    logger?.warn(
      { event: 'crm_automation_pending', ...input.logBindings },
      'CRM update pending; retry uses the saved decision without another model call',
    );
  }
}
