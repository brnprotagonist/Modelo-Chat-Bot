import { describe, expect, it } from 'vitest';
import {
  collectPersistentContactMemory,
  mergeOpportunitySummary,
  quoteScopeFingerprint,
  quoteScopeSnapshot,
  shouldResetOpportunityScope,
} from '../src/sales.js';

describe('structured commercial memory', () => {
  it('stores persistent memory separately from opportunity facts and updates', () => {
    const summary = mergeOpportunitySummary(
      {
        facts: [{ key: 'item', value: 'sofá' }],
        updates: [],
        objection: null,
        memory: [{ key: 'preferred_material', value: 'suede' }],
      },
      {
        factsLearned: [{ key: 'location', value: 'Bertioga' }],
        opportunityUpdates: [{ key: 'stage', value: 'DISCOVERY' }],
        objection: null,
        memoryUpdates: [{ key: 'preferred_material', value: 'courino cinza' }],
      },
    );

    expect(summary.memory).toEqual([{ key: 'preferred_material', value: 'courino cinza' }]);
    expect(quoteScopeSnapshot(summary)).toEqual({
      facts: [
        { key: 'item', value: 'sofá' },
        { key: 'location', value: 'Bertioga' },
      ],
      updates: [{ key: 'stage', value: 'DISCOVERY' }],
    });
  });

  it('replaces the owner summary on each accepted decision instead of accumulating', () => {
    const first = mergeOpportunitySummary(null, {
      factsLearned: [{ key: 'item', value: 'sofá' }],
      opportunityUpdates: [],
      objection: null,
      memoryUpdates: [],
      ownerSummary: 'Cliente quer reformar o sofá. Próximo passo: pedir foto.',
    });
    const second = mergeOpportunitySummary(first, {
      factsLearned: [{ key: 'item', value: 'poltrona' }],
      opportunityUpdates: [],
      objection: null,
      memoryUpdates: [],
      ownerSummary: 'Cliente mudou para a poltrona. Próximo passo: enviar orçamento.',
    });

    expect(second.ownerSummary).toBe(
      'Cliente mudou para a poltrona. Próximo passo: enviar orçamento.',
    );
    expect(JSON.stringify(second)).not.toContain('reformar o sofá');
  });

  it('keeps the previous owner summary when the turn has none', () => {
    const summary = mergeOpportunitySummary(
      {
        facts: [],
        updates: [],
        objection: null,
        ownerSummary: 'Cliente quer o orçamento. Próximo passo: aguardar.',
      },
      {
        factsLearned: [],
        opportunityUpdates: [],
        objection: null,
        memoryUpdates: [],
      },
    );

    expect(summary.ownerSummary).toBe('Cliente quer o orçamento. Próximo passo: aguardar.');
  });

  it('keeps the quote fingerprint stable when only the owner summary changes', () => {
    const before = {
      facts: [{ key: 'item', value: 'sofá' }],
      updates: [{ key: 'stage', value: 'DISCOVERY' }],
      objection: null,
      ownerSummary: 'Cliente quer reformar o sofá. Próximo passo: pedir foto.',
    };
    const after = { ...before, ownerSummary: 'Cliente agora quer a poltrona.' };

    expect(quoteScopeFingerprint(after)).toBe(quoteScopeFingerprint(before));
    expect(quoteScopeSnapshot(after)).toEqual(quoteScopeSnapshot(before));
    expect(JSON.stringify(quoteScopeSnapshot(after))).not.toContain('Cliente');
  });

  it('resets only when the stored opportunity started before the active scope', () => {
    const cutoff = new Date('2026-09-23T13:00:54Z');
    expect(shouldResetOpportunityScope(new Date('2026-09-03T21:08:52Z'), cutoff)).toBe(true);
    expect(shouldResetOpportunityScope(cutoff, cutoff)).toBe(false);
    expect(shouldResetOpportunityScope(new Date('2026-09-24T10:00:00Z'), cutoff)).toBe(false);
    expect(shouldResetOpportunityScope(new Date('2026-09-03T21:08:52Z'), undefined)).toBe(false);
  });

  it('resets stale opportunity facts for a fresh scope while preserving contact memory', () => {
    const summary = mergeOpportunitySummary(
      {
        facts: [
          { key: 'business_segment', value: 'Oficina mecânica' },
          { key: 'current_process', value: 'Responde pelo WhatsApp' },
        ],
        updates: [{ key: 'simulation_topic', value: 'Triagem mecânica' }],
        objection: 'objeção antiga',
        memory: [{ key: 'localizacao', value: 'Bertioga' }],
      },
      {
        factsLearned: [
          { key: 'peca', value: 'Estofado 40x50' },
          { key: 'servico_desejado', value: 'Troca de tecido e espuma' },
        ],
        opportunityUpdates: [{ key: 'stage', value: 'Orçamento em andamento' }],
        objection: null,
        memoryUpdates: [{ key: 'peca', value: 'Estofado 40x50' }],
      },
      { resetScope: true },
    );

    expect(summary.facts).toEqual([
      { key: 'peca', value: 'Estofado 40x50' },
      { key: 'servico_desejado', value: 'Troca de tecido e espuma' },
    ]);
    expect(summary.updates).toEqual([{ key: 'stage', value: 'Orçamento em andamento' }]);
    expect(summary.memory).toEqual([
      { key: 'peca', value: 'Estofado 40x50' },
      { key: 'localizacao', value: 'Bertioga' },
    ]);
    expect(JSON.stringify(quoteScopeSnapshot(summary))).not.toContain('Oficina mecânica');
    expect(JSON.stringify(quoteScopeSnapshot(summary))).not.toContain('Triagem mecânica');
  });

  it('prefers the newest retained value when consolidating prior opportunities', () => {
    expect(
      collectPersistentContactMemory([
        [
          { key: 'preferred_material', value: 'courino cinza' },
          { key: 'region', value: 'Riviera' },
        ],
        [
          { key: 'preferred_material', value: 'suede' },
          { key: 'pet', value: 'cachorro' },
        ],
      ]),
    ).toEqual([
      { key: 'preferred_material', value: 'courino cinza' },
      { key: 'region', value: 'Riviera' },
      { key: 'pet', value: 'cachorro' },
    ]);
  });

  it('deduplicates persistent memory keys case-insensitively and caps retrieval', () => {
    const newest = Array.from({ length: 12 }, (_, index) => ({
      key: `fact_${index}`,
      value: `new-${index}`,
    }));
    const older = [
      { key: 'FACT_0', value: 'stale' },
      { key: 'extra', value: 'older-extra' },
    ];

    const memory = collectPersistentContactMemory([newest, older]);

    expect(memory).toHaveLength(12);
    expect(memory[0]).toEqual({ key: 'fact_0', value: 'new-0' });
    expect(memory).not.toContainEqual({ key: 'FACT_0', value: 'stale' });
    expect(memory).not.toContainEqual({ key: 'extra', value: 'older-extra' });
  });
});
