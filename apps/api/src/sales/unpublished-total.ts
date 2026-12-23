import type { CommercialValueCheck } from './price-authorization.js';

const TOTAL_PATTERN =
  /(?:[,;–—]\s*)?(?:\be\s+)?(?:\b(?:no|em|d[aá]|fica|sai)\s+)*\b(?:juntos|juntas|total|tudo|somando|somados|ao\s+todo|os\s+dois|as\s+duas)\b/iu;
const LAST_CLAUSE_PATTERN = /[,;–—][^,;–—]*$/u;

function sentencesOf(part: string): string[] {
  return part.split(/(?<=[.!?…])\s+|\n+/u).filter((sentence) => sentence.trim());
}

/**
 * A soma que a IA fez ("Juntos dá R$ 170") não está no catálogo e sai da
 * resposta; os preços publicados que ela somou ficam. Sem ao menos um preço com
 * fonte no que sobra, a resposta volta inteira e a trava de preço decide.
 */
export function withoutUnpublishedTotal(
  replyParts: string[],
  check: (text: string) => CommercialValueCheck | null,
): string[] {
  const whole = check(replyParts.join('\n'));
  if (!whole || whole.authorized || whole.values < 2) return replyParts;

  for (const [partIndex, part] of replyParts.entries()) {
    const sentences = sentencesOf(part);
    for (const [index, sentence] of sentences.entries()) {
      const total = TOTAL_PATTERN.exec(sentence);
      if (!total) continue;
      const shorter = [
        sentence.slice(0, total.index),
        sentence.replace(LAST_CLAUSE_PATTERN, ''),
        '',
      ];
      for (const kept of shorter) {
        if (kept === sentence) continue;
        const text = sentences.map((other, at) => (at === index ? kept.trim() : other));
        const candidate = replyParts
          .map((other, at) => (at === partIndex ? text.filter(Boolean).join(' ') : other))
          .filter(Boolean);
        const rest = check(candidate.join('\n'));
        if (rest?.authorized && rest.values > 0) return candidate;
      }
    }
  }
  return replyParts;
}
