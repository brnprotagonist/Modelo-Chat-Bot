import { z } from 'zod';

const id = z.string().uuid();
const name = z.string().trim().min(1).max(80);
const field = z
  .object({
    id,
    name,
    key: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
    type: z.enum(['TEXT', 'NUMBER', 'BOOLEAN', 'DATE']),
    archived: z.boolean().default(false),
    aiEnabled: z.boolean().default(false),
  })
  .strict();
const stage = z
  .object({
    id,
    name,
    commercialStage: z.string().trim().min(1).max(120).nullable(),
    archived: z.boolean().default(false),
  })
  .strict();
export const crmConfigurationSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    tags: z
      .array(
        z
          .object({
            id,
            name,
            color: z.string().regex(/^#[0-9a-f]{6}$/i),
            archived: z.boolean().default(false),
          })
          .strict(),
      )
      .max(100),
    fields: z.array(field).max(40),
    pipelines: z
      .array(
        z
          .object({
            id,
            name,
            archived: z.boolean().default(false),
            stages: z.array(stage).min(1).max(20),
          })
          .strict(),
      )
      .max(10),
    automation: z
      .object({
        tags: z.boolean(),
        fields: z.boolean(),
        stages: z.boolean(),
        assignment: z.boolean(),
        pipelineId: id.nullable(),
        tagRules: z
          .array(
            z
              .object({
                tagId: id,
                temperature: z.enum(['FRIO', 'MORNO', 'QUENTE']).nullable(),
                commercialStage: z.string().max(120).nullable(),
              })
              .strict(),
          )
          .max(100),
        assignmentMode: z.enum(['DEFAULT', 'ROUND_ROBIN']),
        defaultAssignee: z.string().min(1).max(200).nullable(),
      })
      .strict(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const ids = [
      ...config.tags.map((x) => x.id),
      ...config.fields.map((x) => x.id),
      ...config.pipelines.flatMap((x) => [x.id, ...x.stages.map((s) => s.id)]),
    ];
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: 'custom', message: 'duplicate_definition_id' });
    if (new Set(config.fields.map((x) => x.key)).size !== config.fields.length)
      ctx.addIssue({ code: 'custom', message: 'duplicate_field_key' });
    for (const rule of config.automation.tagRules) {
      if (
        !config.tags.some((t) => t.id === rule.tagId && !t.archived) ||
        (!rule.temperature && !rule.commercialStage)
      )
        ctx.addIssue({ code: 'custom', message: 'invalid_tag_rule' });
    }
    if (
      config.automation.pipelineId &&
      !config.pipelines.some((p) => p.id === config.automation.pipelineId && !p.archived)
    )
      ctx.addIssue({ code: 'custom', message: 'invalid_automation_pipeline' });
  });
export type CrmConfiguration = z.infer<typeof crmConfigurationSchema>;
export type CrmValue = string | number | boolean;
export const emptyCrmConfiguration: CrmConfiguration = {
  revision: 0,
  tags: [],
  fields: [],
  pipelines: [],
  automation: {
    tags: false,
    fields: false,
    stages: false,
    assignment: false,
    pipelineId: null,
    tagRules: [],
    assignmentMode: 'DEFAULT',
    defaultAssignee: null,
  },
};

export function parseCrmValue(
  type: CrmConfiguration['fields'][number]['type'],
  raw: unknown,
): CrmValue | null {
  if (type === 'TEXT')
    return typeof raw === 'string' && raw.trim().length > 0 && raw.length <= 1000
      ? raw.trim()
      : null;
  if (type === 'NUMBER') {
    const value =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(raw.trim())
          ? Number(raw.trim().replace(',', '.'))
          : NaN;
    return Number.isFinite(value) && Math.abs(value) <= 1e12 ? value : null;
  }
  if (type === 'BOOLEAN') {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string' && /^(true|sim)$/i.test(raw.trim())) return true;
    if (typeof raw === 'string' && /^(false|n[aã]o)$/i.test(raw.trim())) return false;
    return null;
  }
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(raw + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : null;
}

export type CrmAutomationPlan = {
  tags: string[];
  fields: Record<string, CrmValue>;
  stageId: string | null;
  pipelineId: string | null;
  assignee: string | null;
};
export function planCrmAutomation(
  config: CrmConfiguration,
  decision: {
    commercial_stage: string;
    temperature: string;
    facts_learned: Array<{ key: string; value: string }>;
  },
  state: {
    tags: string[];
    manualTags?: string[];
    fields: Record<string, CrmValue>;
    manualFields: string[];
    stageId: string | null;
    pipelineId: string | null;
    assignee: string | null;
    manualStage: boolean;
    manualAssignee: boolean;
  },
  eligibleAssignees: string[],
  assignmentTurn: number,
): CrmAutomationPlan {
  const result: CrmAutomationPlan = {
    tags: [...state.tags],
    fields: { ...state.fields },
    stageId: state.stageId,
    pipelineId: state.pipelineId,
    assignee: state.assignee,
  };
  if (config.automation.tags) {
    for (const rule of config.automation.tagRules) {
      if (state.manualTags?.includes(rule.tagId)) continue;
      if (rule.temperature && rule.temperature !== decision.temperature) continue;
      if (rule.commercialStage && rule.commercialStage !== decision.commercial_stage) continue;
      if (
        config.tags.some((tag) => tag.id === rule.tagId && !tag.archived) &&
        !result.tags.includes(rule.tagId)
      )
        result.tags.push(rule.tagId);
    }
  }
  if (config.automation.fields) {
    for (const definition of config.fields) {
      if (
        !definition.aiEnabled ||
        definition.archived ||
        state.manualFields.includes(definition.id)
      )
        continue;
      if (/senha|password|token|secret|cpf|cartao|credit_card/i.test(definition.key)) continue;
      const facts = decision.facts_learned.filter((fact) => fact.key === definition.key);
      // Conflicting extractions require review rather than picking an arbitrary value.
      if (facts.length !== 1) continue;
      const value = parseCrmValue(definition.type, facts[0]!.value);
      if (value !== null) result.fields[definition.id] = value;
    }
  }
  if (config.automation.stages && !state.manualStage) {
    const pipeline = config.pipelines.find(
      (pipeline) => pipeline.id === config.automation.pipelineId && !pipeline.archived,
    );
    const matches =
      pipeline?.stages.filter(
        (stage) => !stage.archived && stage.commercialStage === decision.commercial_stage,
      ) ?? [];
    if (pipeline && matches.length === 1) {
      result.pipelineId = pipeline.id;
      result.stageId = matches[0]!.id;
    }
  }
  if (config.automation.assignment && !state.manualAssignee && !state.assignee) {
    const eligible = [...new Set(eligibleAssignees)].sort();
    if (config.automation.assignmentMode === 'DEFAULT') {
      const candidate = config.automation.defaultAssignee;
      if (candidate && eligible.includes(candidate)) result.assignee = candidate;
    } else if (eligible.length && Number.isSafeInteger(assignmentTurn) && assignmentTurn >= 0) {
      result.assignee = eligible[assignmentTurn % eligible.length]!;
    }
  }
  return result;
}
