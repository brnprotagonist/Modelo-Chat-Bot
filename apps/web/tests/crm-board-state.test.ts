import { describe, expect, it } from 'vitest';
import { moveBoardSummary } from '../src/crm-board-state.js';
describe('optimistic Kanban counts', () => {
  it('reverses one failed move without undoing another card or changing financial metrics', () => {
    const summary = {
      open: 3,
      withSentProposal: 1,
      assigned: 0,
      unstaged: 1,
      stageCounts: { a: 2, b: 0 },
    };
    const a = { stageId: 'a', assignee: null },
      b = { stageId: 'b', assignee: null };
    const first = moveBoardSummary(summary, a, b)!;
    const second = moveBoardSummary(first, a, b)!;
    const rolledBack = moveBoardSummary(second, b, a)!;
    expect(rolledBack).toEqual({ ...summary, stageCounts: { a: 1, b: 1 } });
    expect(summary.stageCounts).toEqual({ a: 2, b: 0 });
    expect(moveBoardSummary(summary, { ...a, isDemo: true }, { ...b, isDemo: true })).toBe(summary);
  });
});
