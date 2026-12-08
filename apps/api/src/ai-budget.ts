export type AiBudgetLevel = 'ok' | 'warn50' | 'warn80';

export type AiBudgetSummary = {
  /** `null` quando `AI_MONTHLY_BUDGET_USD` não está configurado. */
  budgetUsd: number | null;
  spentUsd: number;
  /** `null` quando não há orçamento configurado. */
  percent: number | null;
  level: AiBudgetLevel;
};

/** 50% e 80% do orçamento acendem o aviso; 49,9% ainda é `ok`. */
export function aiBudgetLevel(percent: number): AiBudgetLevel {
  if (percent >= 80) return 'warn80';
  if (percent >= 50) return 'warn50';
  return 'ok';
}

export function buildAiBudgetSummary(input: {
  budgetUsd: number | null;
  spentMicroUsd: number;
}): AiBudgetSummary {
  const spentUsd = Math.round(input.spentMicroUsd) / 1_000_000;
  if (input.budgetUsd === null || input.budgetUsd <= 0) {
    return { budgetUsd: null, spentUsd, percent: null, level: 'ok' };
  }
  const exactPercent = (spentUsd / input.budgetUsd) * 100;
  return {
    budgetUsd: input.budgetUsd,
    spentUsd,
    percent: Math.round(exactPercent * 10) / 10,
    level: aiBudgetLevel(exactPercent),
  };
}
