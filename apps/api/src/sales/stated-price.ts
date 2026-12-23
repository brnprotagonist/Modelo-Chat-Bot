import { commercialWords, isNeutralQuestionWord } from './catalog-specificity.js';

type Message = { direction: 'INBOUND' | 'OUTBOUND'; body: string | null };

/** Palavras de quem repete um preço ou nega um desconto sem citar serviço. */
const SENTENCE_WORDS = new Set(
  commercialWords(`
    a o os as e ou eh de do da em na no nos ao por pra pro para pelo pela que mas com
    aqui ai entao so sim nao nem sem bem tb tambem tanto agora hoje infelizmente poxa
    vc vcs voce voces viu ta te gente nossa nosso
    esse essa este esta nesse nessa neste nesta caso ambos mesmo mesma jeito qualquer forma formas
    valor preco quanto fica sai sera seria eh continua mantem segue
    tem temos tenho ha dou damos dar faz fazemos consigo conseguimos oferecemos
    desconto pagamento pagar pix cartao credito debito dinheiro vista
  `),
);
/** "Tem desconto no Pix": sem uma negação, a frase concede em vez de repetir o preço. */
const OFFERS_PATTERN =
  /\b(?:tem|temos|tenho|ha|dou|damos|dar|faz|fazemos|consig\w+|oferec\w+|desconto)\b/;
const DENIES_PATTERN = /\b(?:nao|nem|sem)\b/;
const PAYMENT_WORD =
  /^(?:pag\w*|aceit\w*|pix|cartao|credito|debito|dinheiro|vista|descont\w*|parcel\w*|vez|vezes|juros|barat\w*|abaix\w*|se|eu|em|no|na|pra|mim|consegue|conseguem|da|ok|sim|obrigad[oa]|uns)$/;
/** "Uns 10%", "em 3x", "por 100": o número é da condição. Em "e o de 2?" ele é do item. */
const PAYMENT_NUMBER = /\bpor\s+\d{1,3}\b|\b\d{1,3}\s*(?:%|x\b|vez(?:es)?\b|parcelas?\b)/giu;

/**
 * "Aqui no Pix é o mesmo valor", "Não tem desconto no Pix, o valor fica": retoma um
 * preço sem dizer de qual serviço e sem oferecer nada.
 */
export function repeatsPrice(sentence: string): boolean {
  const words = commercialWords(sentence);
  const text = words.join(' ');
  return (
    words.every((word) => SENTENCE_WORDS.has(word)) &&
    (!OFFERS_PATTERN.test(text) || DENIES_PATTERN.test(text))
  );
}

function asksOnlyAboutPayment(message: string): boolean {
  return commercialWords(message.replace(PAYMENT_NUMBER, ' ')).every(
    (word) => PAYMENT_WORD.test(word) || isNeutralQuestionWord(word),
  );
}

/**
 * A última resposta com preço e a conversa antes dela. `null` quando o cliente
 * já falou de outra coisa que não pagamento: o preço pode ser de outro pedido.
 */
export function lastPricedReply<T extends Message>(
  messages: readonly T[],
  statesPrice: (text: string) => boolean,
): { body: string; earlier: T[] } | null {
  let end = messages.length;
  while (end > 0) {
    let start = end;
    while (start > 0 && messages[start - 1]!.direction === 'OUTBOUND') start -= 1;
    const body = messages
      .slice(start, end)
      .map((message) => message.body ?? '')
      .join('\n');
    if (statesPrice(body)) return { body, earlier: messages.slice(0, start) };
    if (start === 0 || !asksOnlyAboutPayment(messages[start - 1]!.body ?? '')) return null;
    end = start - 1;
  }
  return null;
}
