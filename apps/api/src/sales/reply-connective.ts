import { sentencesOf } from './unconfirmed-time.js';

/** "É" fica fora: só a conjunção sem acento liga duas frases. */
const CONNECTIVE_PATTERN =
  /^([^\p{L}\p{N}]*)(?:enquanto isso|al[eé]m disso|ent[aã]o|mas|aí|e)(?=[\s,])[\s,]*/iu;

function key(sentence: string): string {
  return (
    sentence
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).join(' ');
}

/** A mesma frase, mesmo que uma trava ou a divisão de bolhas tenha cortado uma ponta. */
function sameSentence(left: string, right: string): boolean {
  return (
    left.startsWith(right) || right.startsWith(left) || left.endsWith(right) || right.endsWith(left)
  );
}

export function withoutConnective(sentence: string): string {
  let rest = sentence.normalize('NFC');
  while (CONNECTIVE_PATTERN.test(rest)) rest = rest.replace(CONNECTIVE_PATTERN, '$1');
  if (key(rest).split(' ').length < 2) return sentence;
  return rest.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (_, lead: string, letter: string) => {
    return lead + letter.toUpperCase();
  });
}

/**
 * Tira o "Enquanto isso", "Além disso", "Mas" ou "E" de uma frase do modelo que
 * perdeu a frase anterior numa trava: sozinha, ela responde a algo que o cliente
 * não leu. Texto do backend e resposta inteira do modelo não mudam.
 */
export function withoutDanglingConnectives(
  replyParts: string[],
  modelParts: readonly string[],
): string[] {
  const written = modelParts.flatMap(sentencesOf).map(key).filter(Boolean);
  let previous = '';
  let changed = false;
  const parts = replyParts.map((part) =>
    sentencesOf(part).reduce((text, sentence) => {
      const current = key(sentence);
      if (!current) return text;
      const before = previous;
      previous = current;
      if (!CONNECTIVE_PATTERN.test(sentence.normalize('NFC'))) return text;
      const position = written.findIndex((candidate) => sameSentence(candidate, current));
      if (position <= 0) return text;
      // A bolha dividida no meio da frase continua a própria frase, não a anterior.
      const lead = written.slice(position - 1, position + 1);
      if (before && lead.some((candidate) => sameSentence(candidate, before))) return text;
      changed = true;
      return text.replace(sentence, () => withoutConnective(sentence));
    }, part),
  );
  return changed ? parts : replyParts;
}
