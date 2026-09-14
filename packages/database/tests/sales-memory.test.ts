import { describe, expect, it } from 'vitest';
import {
  collectPersistentContactMemory,
  mergeOpportunitySummary,
  quoteScopeSnapshot,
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
