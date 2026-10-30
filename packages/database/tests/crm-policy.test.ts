import { describe, expect, it } from 'vitest';
import {
  crmConfigurationSchema,
  emptyCrmConfiguration,
  parseCrmValue,
  planCrmAutomation,
  readyCrmConfiguration,
} from '../src/crm-policy.js';
const tag = '00000000-0000-4000-8000-000000000001';
const field = '00000000-0000-4000-8000-000000000002';
const pipeline = '00000000-0000-4000-8000-000000000003';
const stage = '00000000-0000-4000-8000-000000000004';
const config = crmConfigurationSchema.parse({
  ...emptyCrmConfiguration,
  tags: [{ id: tag, name: 'Quente', color: '#ff0000' }],
  fields: [{ id: field, key: 'employees', name: 'Funcionários', type: 'NUMBER', aiEnabled: true }],
  pipelines: [
    {
      id: pipeline,
      name: 'Vendas',
      stages: [{ id: stage, name: 'Proposta', commercialStage: 'OFFER' }],
    },
  ],
  automation: {
    ...emptyCrmConfiguration.automation,
    tags: true,
    fields: true,
    stages: true,
    assignment: true,
    pipelineId: pipeline,
    tagRules: [{ tagId: tag, temperature: 'QUENTE', commercialStage: null }],
    assignmentMode: 'ROUND_ROBIN',
  },
});
const decision = {
  commercial_stage: 'OFFER',
  temperature: 'QUENTE',
  facts_learned: [{ key: 'employees', value: '20' }],
};
const state = {
  tags: [],
  fields: {},
  manualFields: [],
  stageId: null,
  pipelineId: null,
  assignee: null,
  manualStage: false,
  manualAssignee: false,
};
describe('CRM deterministic automation', () => {
  it('provides ready columns and maps accepted stages without changing manual decisions', () => {
    const ready = readyCrmConfiguration();
    expect(ready.pipelines[0]!.stages.map((s) => s.name)).toEqual([
      'Novo contato',
      'Qualificação',
      'Proposta',
      'Negociação',
      'Atendimento humano',
    ]);
    expect(ready.automation.stages).toBe(true);
    expect(ready.automation.fields).toBe(false);
    for (const [commercial, name] of [
      ['DISCOVERY', 'Novo contato'],
      ['QUALIFICATION', 'Qualificação'],
      ['OFFER', 'Proposta'],
      ['CLOSING', 'Negociação'],
      ['HANDOFF', 'Atendimento humano'],
    ]) {
      const plan = planCrmAutomation(
        ready,
        { ...decision, commercial_stage: commercial! },
        state,
        [],
        0,
      );
      expect(ready.pipelines[0]!.stages.find((s) => s.id === plan.stageId)?.name).toBe(name);
    }
    expect(
      planCrmAutomation(ready, decision, { ...state, manualStage: true }, [], 0).stageId,
    ).toBeNull();
    expect(
      planCrmAutomation(ready, { ...decision, commercial_stage: 'WON' }, state, [], 0).stageId,
    ).toBeNull();
    const handoff = planCrmAutomation(
      ready,
      { ...decision, commercial_stage: 'aguardando equipe', proposed_action: 'HANDOFF' },
      state,
      [],
      0,
    );
    expect(ready.pipelines[0]!.stages.find((s) => s.id === handoff.stageId)?.name).toBe(
      'Atendimento humano',
    );
    const quote = planCrmAutomation(
      ready,
      {
        ...decision,
        commercial_stage: 'orçamento solicitado',
        proposed_action: 'REQUEST_QUOTE',
        missing_required_fields: [],
      },
      state,
      [],
      0,
    );
    expect(ready.pipelines[0]!.stages.find((s) => s.id === quote.stageId)?.name).toBe('Proposta');
    for (const [commercial, expected] of [
      ['Qualificação', 'Qualificação'],
      ['Proposta', 'Proposta'],
      ['Negociação', 'Negociação'],
      ['Fechamento', 'Negociação'],
      ['Atendimento humano', 'Atendimento humano'],
    ]) {
      const plan = planCrmAutomation(
        ready,
        { ...decision, commercial_stage: commercial! },
        state,
        [],
        0,
      );
      expect(ready.pipelines[0]!.stages.find((s) => s.id === plan.stageId)?.name).toBe(expected);
    }
  });
  it('uses the accepted sales decision without another model call', () => {
    expect(planCrmAutomation(config, decision, state, ['ana', 'bia'], 1)).toEqual({
      tags: [tag],
      fields: { [field]: 20 },
      stageId: stage,
      pipelineId: pipeline,
      assignee: 'bia',
    });
  });
  it('preserves manual corrections and does not invent assignees', () => {
    const manual = {
      ...state,
      fields: { [field]: 30 },
      manualFields: [field],
      manualStage: true,
      manualAssignee: true,
    };
    const result = planCrmAutomation(config, decision, manual, [], 0);
    expect(result.fields[field]).toBe(30);
    expect(result.stageId).toBeNull();
    expect(result.assignee).toBeNull();
  });
  it('leaves automation disabled by default', () => {
    expect(planCrmAutomation(emptyCrmConfiguration, decision, state, ['ana'], 0)).toEqual({
      ...state,
      manualFields: undefined,
      manualStage: undefined,
      manualAssignee: undefined,
    });
  });
  it('validates typed values, including impossible dates and injection text', () => {
    expect(parseCrmValue('DATE', '2026-02-30')).toBeNull();
    expect(parseCrmValue('DATE', '2028-02-29')).toBe('2028-02-29');
    expect(parseCrmValue('NUMBER', '1; DROP TABLE contacts')).toBeNull();
    expect(parseCrmValue('NUMBER', Infinity)).toBeNull();
    expect(parseCrmValue('BOOLEAN', 'não')).toBe(false);
    expect(parseCrmValue('BOOLEAN', 'talvez')).toBeNull();
  });
});
