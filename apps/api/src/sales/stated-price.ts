import { commercialWords, isNeutralQuestionWord } from './catalog-specificity.js';

type Message = { direction: 'INBOUND' | 'OUTBOUND'; body: string | null };

const SAME_PRICE_PATTERN = /\bmesm[oa] (?:valor|preco)\b|\b(?:valor|preco)\b.*\bmesmo jeito\b/;
const SENTENCE_WORD =
  /^(?:a|ai|aqui|ambos|ao|cartao|continua|credito|de|debito|dinheiro|do|e|eh|em|entao|esta|fica|jeito|mantem|mesmo|mesma|na|no|nos|o|os|ou|para|pelo|pix|por|pra|preco|quanto|sai|segue|sera|seria|sim|so|ta|tambem|tanto|tb|valor|vc|viu|vista|voce)$/;
const PAYMENT_WORD =
  /^(?:pag\w*|pix|cartao|credito|debito|dinheiro|vista|descont\w*|parcel\w*|vez|vezes|juros|barat\w*|abaix\w*|se|eu|em|no|na|pra|mim|consegue|conseguem|da|ok|sim|obrigad[oa]|uns|\d{1,3}x?|x)$/;

/**
 * "Aqui no Pix é o mesmo valor" ou "O valor fica do mesmo jeito": retoma um preço
 * sem dizer de qual serviço.
 */
export function saysSamePrice(sentence: string): boolean {
  const words = commercialWords(sentence);
  return (
    SAME_PRICE_PATTERN.test(words.join(' ')) && words.every((word) => SENTENCE_WORD.test(word))
  );
}

function asksOnlyAboutPayment(message: string): boolean {
  return commercialWords(message).every(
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
