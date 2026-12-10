import { describe, expect, it } from 'vitest';
import type { ClaimedSalesJob } from '@pulso/database';
import type { SalesRound } from '../src/sales/round.js';
import { applyStageAndCrmAfterReply } from '../src/sales/stage-crm.js';

const job = {
  id: 'job-stage',
  tenantId: '11111111-1111-4111-8111-111111111111',
  conversationId: '22222222-2222-4222-8222-222222222222',
} as unknown as ClaimedSalesJob;

function round(): SalesRound {
  return {
    data: async () => ({ contact: { id: 'contact-1' } }),
  } as unknown as SalesRound;
}

describe('Etapa depois da resposta', () => {
  it('tenta mover de novo uma vez quando a primeira falha', async () => {
    const attempts: string[] = [];
    const logs: Array<Record<string, unknown>> = [];
    await applyStageAndCrmAfterReply({
      database: {
        moveContactStageForAI: async (
          _tenantId: string,
          contactId: string,
          stage: string | null,
        ) => {
          attempts.push(`${contactId}:${stage}`);
          if (attempts.length === 1) throw new Error('banco indisponível');
        },
        applyCrmAutomation: async () => undefined,
      } as never,
      job,
      round: round(),
      stage: 'Aguardando pagamento',
      crmEnabled: false,
      logBindings: { event: 'base' },
      logger: {
        warn: (bindings) => logs.push(bindings),
        error: (bindings) => logs.push(bindings),
      },
    });
    expect(attempts).toEqual(['contact-1:Aguardando pagamento', 'contact-1:Aguardando pagamento']);
    expect(logs).toEqual([]);
  });

  it('loga erro depois da segunda falha, não só um aviso', async () => {
    const logs: Array<{ level: string; bindings: Record<string, unknown> }> = [];
    await applyStageAndCrmAfterReply({
      database: {
        moveContactStageForAI: async () => {
          throw new Error('etapa travada');
        },
        applyCrmAutomation: async () => undefined,
      } as never,
      job,
      round: round(),
      stage: 'Aguardando pagamento',
      crmEnabled: false,
      logBindings: { tenantId: job.tenantId },
      logger: {
        warn: (bindings) => logs.push({ level: 'warn', bindings }),
        error: (bindings) => logs.push({ level: 'error', bindings }),
      },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.level).toBe('error');
    expect(logs[0]!.bindings).toMatchObject({
      event: 'contact_stage_pending',
      tenantId: job.tenantId,
      reason: 'etapa travada',
      attempts: 2,
    });
  });
});
