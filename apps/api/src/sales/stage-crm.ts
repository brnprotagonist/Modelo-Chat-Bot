import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import type { contactStageForDecision } from './decision.js';
import type { SalesRound } from './round.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Move a Etapa do contato e aplica a automação de CRM da decisão aceita.
 *
 * Roda depois do envio: nenhuma das duas muda a resposta ao cliente, e o CRM
 * trava a conversa antes da oportunidade, na ordem inversa do pedido de
 * orçamento. A Etapa tenta de novo uma vez e, se ainda falhar, vira erro no
 * log; o evento de CRM continua PENDING para a recuperação do painel.
 */
export async function applyStageAndCrmAfterReply(input: {
  database: Pick<Database, 'moveContactStageForAI' | 'applyCrmAutomation'>;
  job: ClaimedSalesJob;
  round: SalesRound;
  stage: ReturnType<typeof contactStageForDecision>;
  crmEnabled: boolean;
  logBindings: Record<string, unknown>;
  logger:
    | {
        warn(bindings: Record<string, unknown>, message?: string): void;
        error?(bindings: Record<string, unknown>, message?: string): void;
      }
    | undefined;
}): Promise<void> {
  const { database, job, logger } = input;
  if (input.stage) {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const data = await input.round.data();
        await database.moveContactStageForAI(job.tenantId, data.contact.id, input.stage);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError !== null) {
      const bindings = {
        event: 'contact_stage_pending',
        ...input.logBindings,
        reason: lastError instanceof Error ? lastError.message : 'unknown error',
      };
      const report = logger?.error ?? logger?.warn;
      report?.({ ...bindings, attempts: 2 }, 'contact stage not moved after retry');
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
