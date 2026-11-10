export type BoardSummary = {
  open: number;
  withSentProposal: number | null;
  assigned: number;
  unstaged: number;
  stageCounts: Record<string, number>;
};
type Position = { stageId: string | null; assignee: string | null; isDemo?: boolean };

export function moveBoardSummary(
  summary: BoardSummary | null,
  before: Position,
  after: Position,
): BoardSummary | null {
  if (!summary || before.isDemo) return summary;
  const counts = { ...summary.stageCounts };
  if (before.stageId) counts[before.stageId] = Math.max(0, (counts[before.stageId] ?? 0) - 1);
  if (after.stageId) counts[after.stageId] = (counts[after.stageId] ?? 0) + 1;
  return {
    ...summary,
    stageCounts: counts,
    unstaged: summary.unstaged + Number(!after.stageId) - Number(!before.stageId),
    assigned: summary.assigned + Number(Boolean(after.assignee)) - Number(Boolean(before.assignee)),
  };
}
