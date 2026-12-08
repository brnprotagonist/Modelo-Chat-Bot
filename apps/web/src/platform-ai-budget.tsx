export type AiBudgetLevel = 'ok' | 'warn50' | 'warn80';

export type AiBudgetSummary = {
  budgetUsd: number | null;
  spentUsd: number;
  percent: number | null;
  level: AiBudgetLevel;
};

const usd = (value: number) =>
  `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Faixa de orçamento de IA no topo da administração da plataforma. Sem
 * orçamento configurado o painel não inventa número: diz que não há orçamento.
 */
export function aiBudgetNotice(summary: AiBudgetSummary): {
  tone: 'quiet' | 'attention' | 'danger';
  text: string;
} {
  if (summary.budgetUsd === null) {
    return { tone: 'quiet', text: 'Orçamento de IA não configurado' };
  }
  const numbers = `${usd(summary.spentUsd)} de ${usd(summary.budgetUsd)}`;
  if (summary.level === 'warn80') {
    return {
      tone: 'danger',
      text: `Gasto de IA passou de 80% do orçamento do mês (${numbers})`,
    };
  }
  if (summary.level === 'warn50') {
    return {
      tone: 'attention',
      text: `Gasto de IA passou de 50% do orçamento do mês (${numbers})`,
    };
  }
  return { tone: 'quiet', text: `Gasto de IA no mês: ${numbers}` };
}

export function PlatformAiBudgetBanner({ summary }: { summary: AiBudgetSummary | null }) {
  if (!summary) return null;
  const notice = aiBudgetNotice(summary);
  if (notice.tone === 'quiet') {
    return <p className={`platform-ai-budget ${notice.tone}`}>{notice.text}</p>;
  }
  return (
    <p
      className={`platform-ai-budget ${notice.tone}`}
      role={notice.tone === 'danger' ? 'alert' : 'status'}
    >
      {notice.text}
    </p>
  );
}
