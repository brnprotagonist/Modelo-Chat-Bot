function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Unidade de tempo ou pessoa que o catálogo publicado não expressa. */
const unsupportedCatalogUnit =
  /\b(?:por|cada|ao)\s+(?:\d+\s+)?(?:dia|pessoa|pessoas|funcionari[oa]s?|funcionaria|colaborador(?:a)?s?|participantes?|alunas?|alunos?|cabeca|cabecas|mes|meses|hora|horas|parcela|parcelas|semana|semanas|ano|anos|trimestre|trimestres|semestre|semestres|turma|turmas)\b|\b(?:mensal|mensais?|bimestral|bimestrais?|trimestral|trimestrais?|semestral|semestrais?|anual|anuais?|semanal|semanais?)\b|\ba\s+cada\s+(?:\d+\s+)?(?:dias?|semanas?|meses|anos?)\b/u;

function basisWords(text: string): string[] {
  return text.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** A base dita só é a do dono se for igual ou o início dela em palavras inteiras. */
export function basisCovers(basis: string, stated: string): boolean {
  const ownerWords = basisWords(basis);
  const statedWords = basisWords(stated);
  return statedWords.length > 0 && statedWords.every((word, index) => word === ownerWords[index]);
}

function textStatesPhrase(text: string, phrase: string): boolean {
  const textWords = basisWords(text);
  const phraseWords = basisWords(phrase);
  return (
    phraseWords.length > 0 &&
    textWords.some((_, index) =>
      phraseWords.every((word, offset) => textWords[index + offset] === word),
    )
  );
}

/** A base de cobrança e a duração ditas são as que o dono publicou para o item. */
export function itemTermsCover(
  item: { chargedBy?: string | undefined; durationDays?: number | null | undefined },
  clause: string,
  priceTail: string,
): boolean {
  const basis = plain(item.chargedBy ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  const unsupportedCovered = [
    ...priceTail.matchAll(new RegExp(unsupportedCatalogUnit.source, 'gu')),
  ].every((mention) => basisCovers(basis, mention[0]));
  const knownBasesCovered = ['por sessao', 'por unidade', 'por curso'].every(
    (phrase) => !textStatesPhrase(priceTail, phrase) || basisCovers(basis, phrase),
  );
  const inventedBasis =
    !basis && /\bpor\s+(?:aula|atendimento|visita|projeto|item|servico)\b/u.test(priceTail);
  return (
    unsupportedCovered &&
    knownBasesCovered &&
    !inventedBasis &&
    (!basisWords(basis).includes('curso') ||
      [...(clause + ' ' + priceTail).matchAll(/\b(\d+)\s*dias\b/gu)].every(
        (duration) => Number(duration[1]) === item.durationDays,
      ))
  );
}
