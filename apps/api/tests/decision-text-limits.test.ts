import type { ZodString } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import { DECISION_TEXT_LIMIT, QUOTE_REQUEST_TEXT_LIMIT } from '../src/sales/contracts.js';
import { RejectedDecisionError, validateSalesDecision } from '../src/sales/decision.js';
import { salesDecisionSchemaForContext } from '../src/sales/openai.js';

const context = buildContextPack({
  tenant: { id: 'tenant-text-limits', name: 'Empresa Teste' },
  contact: { name: 'Cliente' },
  playbookVersion: '1.0',
  playbookMarkdown: '# Playbook\n\n## Identidade\nAssistente virtual.',
  approvedSources: ['PLAYBOOK.md'],
  opportunitySummary: null,
  recentMessages: [{ direction: 'INBOUND', body: 'Oi', sentAt: new Date(0) }],
});

const baseDecision = {
  reply_parts: ['Me conta um pouco mais sobre o que você precisa'],
  intent: 'DISCOVERY',
  commercial_stage: 'DISCOVERY',
  contact_stage: 'Em atendimento' as const,
  temperature: 'MORNO' as const,
  signals: [],
  classification_reason: 'Cliente iniciou a conversa.',
  owner_summary: 'Cliente iniciou a conversa.\nPróximo passo: entender a necessidade.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:1.0'],
  knowledge_status: 'SUFFICIENT' as const,
  missing_required_fields: [],
  next_best_action: 'Entender a necessidade.',
  proposed_action: 'REPLY_ONLY' as const,
  chasing_pending_subject: false,
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
};

const modelSchema = salesDecisionSchemaForContext({
  playbook: { version: '1.0' },
  approved_sources: [],
});
const shape = modelSchema.shape;

/** Todo texto livre do turno, com o limite que o modelo vê no schema. */
const limitedFields: Array<{ name: string; field: ZodString; limit: number }> = [
  { name: 'intent', field: shape.intent, limit: DECISION_TEXT_LIMIT.LABEL },
  { name: 'commercial_stage', field: shape.commercial_stage, limit: DECISION_TEXT_LIMIT.LABEL },
  {
    name: 'classification_reason',
    field: shape.classification_reason,
    limit: DECISION_TEXT_LIMIT.LABEL,
  },
  { name: 'objection', field: shape.objection.unwrap(), limit: DECISION_TEXT_LIMIT.LABEL },
  { name: 'next_best_action', field: shape.next_best_action, limit: DECISION_TEXT_LIMIT.LABEL },
  {
    name: 'owner_summary',
    field: shape.owner_summary,
    limit: DECISION_TEXT_LIMIT.OWNER_SUMMARY,
  },
  { name: 'signals[]', field: shape.signals.element, limit: DECISION_TEXT_LIMIT.LABEL },
  {
    name: 'media_observations[]',
    field: shape.media_observations.element,
    limit: DECISION_TEXT_LIMIT.NOTE,
  },
  {
    name: 'missing_required_fields[]',
    field: shape.missing_required_fields.element,
    limit: DECISION_TEXT_LIMIT.LABEL,
  },
  {
    name: 'facts_learned[].key',
    field: shape.facts_learned.element.shape.key,
    limit: DECISION_TEXT_LIMIT.LABEL,
  },
  {
    name: 'facts_learned[].value',
    field: shape.facts_learned.element.shape.value,
    limit: DECISION_TEXT_LIMIT.NOTE,
  },
  {
    name: 'memory_updates[].value',
    field: shape.memory_updates.element.shape.value,
    limit: DECISION_TEXT_LIMIT.NOTE,
  },
  {
    name: 'opportunity_updates[].value',
    field: shape.opportunity_updates.element.shape.value,
    limit: DECISION_TEXT_LIMIT.NOTE,
  },
  {
    name: 'handoff.reason',
    field: shape.handoff.shape.reason.unwrap(),
    limit: DECISION_TEXT_LIMIT.LABEL,
  },
  {
    name: 'quote_request.item',
    field: shape.quote_request.unwrap().unwrap().shape.item,
    limit: DECISION_TEXT_LIMIT.LABEL,
  },
  {
    name: 'quote_request.quantity',
    field: shape.quote_request.unwrap().unwrap().shape.quantity.unwrap(),
    limit: QUOTE_REQUEST_TEXT_LIMIT,
  },
  {
    name: 'quote_request.measurements',
    field: shape.quote_request.unwrap().unwrap().shape.measurements.unwrap(),
    limit: QUOTE_REQUEST_TEXT_LIMIT,
  },
  {
    name: 'quote_request.desired_date',
    field: shape.quote_request.unwrap().unwrap().shape.desired_date.unwrap(),
    limit: QUOTE_REQUEST_TEXT_LIMIT,
  },
];

describe('limites dos textos livres da decisão', () => {
  it('declara maxLength e a descrição em cada campo limitado do schema do modelo', () => {
    for (const { name, field, limit } of limitedFields) {
      expect(field.safeParse('a'.repeat(limit)).success, name).toBe(true);
      expect(field.safeParse('a'.repeat(limit + 1)).success, name).toBe(false);
      expect(field.description, name).toBe(`Até ${limit} caracteres.`);
    }
  });

  it('corta um texto longo no limite da palavra e mantém o turno aceito', () => {
    const decision = validateSalesDecision(
      { ...baseDecision, classification_reason: `${'palavra '.repeat(40)}fim` },
      context,
    );

    expect(decision.classification_reason.length).toBeLessThanOrEqual(DECISION_TEXT_LIMIT.LABEL);
    expect(decision.classification_reason).toMatch(/^(?:palavra )*palavra…$/u);
    expect(decision.reply_parts).toEqual(baseDecision.reply_parts);
  });

  it('corta as notas para o dono sem recusar o turno', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision,
        signals: ['s'.repeat(450)],
        facts_learned: [{ key: 'dor', value: 'x'.repeat(450) }],
        media_observations: ['y'.repeat(450)],
        memory_updates: [{ key: 'preferencia', value: 'z'.repeat(450) }],
        opportunity_updates: [{ key: 'estagio', value: 'w'.repeat(450) }],
        handoff: { requested: false, reason: 'r'.repeat(450), reason_code: null },
        quote_request: null,
      },
      context,
    );

    expect(decision.signals[0]).toHaveLength(DECISION_TEXT_LIMIT.LABEL);
    expect(decision.facts_learned[0]?.value).toHaveLength(DECISION_TEXT_LIMIT.NOTE);
    expect(decision.media_observations[0]).toHaveLength(DECISION_TEXT_LIMIT.NOTE);
    expect(decision.memory_updates[0]?.value).toHaveLength(DECISION_TEXT_LIMIT.NOTE);
    expect(decision.opportunity_updates[0]?.value).toHaveLength(DECISION_TEXT_LIMIT.NOTE);
    expect(decision.handoff.reason).toHaveLength(DECISION_TEXT_LIMIT.LABEL);
    expect(decision.facts_learned[0]?.value.endsWith('…')).toBe(true);
  });

  it('mantém o limite atual do texto ao cliente', () => {
    const replyPart = shape.reply_parts.element;

    expect(replyPart.safeParse('a'.repeat(600)).success).toBe(true);
    expect(replyPart.safeParse('a'.repeat(601)).success).toBe(false);
    expect(replyPart.description).toBeUndefined();
  });

  it('aceita texto longo, chave extra e lista acima do máximo depois de normalizar', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision,
        classification_reason: `${'palavra '.repeat(40)}fim`,
        signals: Array.from({ length: 15 }, (_, index) => `sinal ${index}`),
        facts_learned: Array.from({ length: 21 }, (_, index) => ({
          key: `fato ${index}`,
          value: `valor ${index}`,
          extra: 'ignorado',
        })),
        extra_key: 'ignorado',
        handoff: { requested: false, reason: null, reason_code: null, extra_key: 'ignorado' },
      },
      context,
    );

    expect(decision.classification_reason.length).toBeLessThanOrEqual(DECISION_TEXT_LIMIT.LABEL);
    expect(decision.signals).toHaveLength(12);
    expect(decision.facts_learned).toHaveLength(20);
    expect(decision.facts_learned[0]).toEqual({ key: 'fato 0', value: 'valor 0' });
    expect(decision).not.toHaveProperty('extra_key');
    expect(decision.handoff).not.toHaveProperty('extra_key');
    expect(decision.reply_parts).toEqual(baseDecision.reply_parts);
  });

  it('recusa enum de ação inválido e loga apenas caminho e código do problema', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(() =>
        validateSalesDecision({ ...baseDecision, proposed_action: 'COMPRAR' }, context),
      ).toThrow(RejectedDecisionError);

      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]?.[0]);
      expect(line).not.toContain('\n');
      expect(JSON.parse(line)).toEqual({
        event: 'sales_decision_schema_rejected',
        issues: [{ path: 'proposed_action', code: expect.any(String) }],
      });
      // O valor recebido nunca entra no log.
      expect(line).not.toContain('COMPRAR');
    } finally {
      warn.mockRestore();
    }
  });
});
