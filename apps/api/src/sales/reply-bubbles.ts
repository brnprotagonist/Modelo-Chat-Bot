import { sentencesOf } from './unconfirmed-time.js';

const SENTENCE_END = /[.!?…:]["')]*$|\p{Extended_Pictographic}\uFE0F?$/u;

const DANGLING_END_PATTERN =
  /(?:[\s,;:–—]+|^)(?:e|ou|mas|então|entao|aí|daí|que|o|a|os|as|um|uma|de|do|da|no|na|em|com|por|pra|para|fica|dá|sai|quem|porque|se)$/iu;

/** O trecho sem as palavras que só faziam sentido com o que foi cortado depois dele. */
export function withoutDanglingEnd(text: string): string {
  let kept = text.trim();
  while (DANGLING_END_PATTERN.test(kept)) kept = kept.replace(DANGLING_END_PATTERN, '');
  return kept.replace(/[\s,;:–—]+$/u, '');
}

/** O modelo às vezes corta a própria frase em duas bolhas: ela volta a ser uma só. */
export function joinBrokenSentences(parts: readonly string[]): string[] {
  const joined: string[] = [];
  for (const part of parts) {
    const previous = joined.at(-1);
    if (previous !== undefined && !SENTENCE_END.test(previous) && /^\p{Ll}/u.test(part)) {
      joined[joined.length - 1] = `${previous} ${part}`;
    } else {
      joined.push(part);
    }
  }
  return joined;
}

/** "sem forçar nada" + "Me diz seu nome": a emenda leva o ponto que a bolha dispensava. */
export function joinSentences(sentences: readonly string[]): string {
  return sentences
    .map((sentence, index) =>
      index < sentences.length - 1 && !SENTENCE_END.test(sentence.trim())
        ? `${sentence.trim()}.`
        : sentence.trim(),
    )
    .join(' ');
}

/**
 * Duas bolhas que sempre terminam a frase. A primeira leva o máximo de frases que
 * cabe em `limit`, desde que a segunda também caiba. Sem um corte assim, a frase
 * comprida sai inteira: uma bolha maior é melhor que uma frase partida no meio
 * ("então o valor quem" / "confirma é a equipe", produção de 29/12/2026).
 */
export function wholeSentenceBubbles(parts: readonly string[], limit: number): string[] {
  const sentences = joinBrokenSentences(parts).flatMap(sentencesOf);
  if (sentences.length < 2) return sentences;
  const cuts = sentences
    .slice(1)
    .map((_, index) => [
      joinSentences(sentences.slice(0, index + 1)),
      joinSentences(sentences.slice(index + 1)),
    ]);
  const longest = (cut: readonly string[]) => Math.max(...cut.map(({ length }) => length));
  return (
    cuts.filter((cut) => longest(cut) <= limit).at(-1) ??
    cuts.reduce((best, cut) => (longest(cut) < longest(best) ? cut : best))
  );
}
