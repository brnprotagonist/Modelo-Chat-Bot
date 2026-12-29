import { type CommercialValueCheck, statedCents } from './price-authorization.js';
import { withoutDanglingEnd } from './reply-bubbles.js';
import { splitsSentence } from './unapproved-price-part.js';

const TOTAL_PATTERN =
  /(?:[,;–—]\s*)?(?:\be\s+)?(?:\b(?:no|em|d[aá]|fica|sai)\s+)*\b(?:juntos|juntas|total|tudo|somando|somados|ao\s+todo|os\s+dois|as\s+duas)\b/iu;
/** Da última pausa até o fim; a vírgula de "R$ 115,00" não é pausa. */
const LAST_CLAUSE_PATTERN = /(?:,(?!\d)|[;–—])(?:[^,;–—]|,(?=\d))*$/u;

function sentencesOf(part: string): string[] {
  return part.split(/(?<=[.!?…])\s+|\n+/u).filter((sentence) => sentence.trim());
}

/** "R$ 95 o banho e R$ 20 o leva e traz. Dá R$ 115": o último valor soma os anteriores. */
function endsWithSum(text: string): boolean {
  const cents = statedCents(text);
  const sum = cents.pop();
  return (
    cents.length > 1 && sum === cents.reduce<number>((total, value) => total + (value ?? 0), 0)
  );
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
    const continues = partIndex > 0 && splitsSentence(replyParts[partIndex - 1]!, part);
    for (const [index, sentence] of sentences.entries()) {
      const total = TOTAL_PATTERN.exec(sentence);
      const untilHere = [...replyParts.slice(0, partIndex), ...sentences.slice(0, index + 1)];
      const isWholeSentence = index > 0 || !continues;
      if (!total && !(isWholeSentence && endsWithSum(untilHere.join('\n')))) continue;
      const shorter = [
        ...(total ? [sentence.slice(0, total.index)] : []),
        sentence.replace(LAST_CLAUSE_PATTERN, ''),
        '',
      ];
      for (const kept of shorter) {
        if (kept === sentence) continue;
        const text = sentences.map((other, at) =>
          at === index ? withoutDanglingEnd(kept) : other,
        );
        const candidate = replyParts
          .map((other, at) => (at === partIndex ? text.filter(Boolean).join(' ') : other))
          .filter(Boolean);
        const rest = check(candidate.join('\n'));
        if (rest?.authorized && rest.values > 0 && rest.values < whole.values) return candidate;
      }
    }
  }
  return replyParts;
}
