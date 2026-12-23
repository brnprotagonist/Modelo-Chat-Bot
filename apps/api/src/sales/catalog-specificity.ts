type NamedItem = { name: string };

const NAME_CONNECTIVES = new Set(['para', 'por', 'com', 'das', 'dos', 'nas', 'nos']);

/** "Só o banho, sem tosa": o item maior foi citado para ser recusado. */
const EXCLUSION_PATTERN = /\b(?:sem|so|somente|apenas|nao|nem|menos)\b/;

export function commercialWords(text: string): string[] {
  return (
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      // "Anti-rábica" e "anti rábica" pedem a "antirrábica" do catálogo.
      .replace(/\banti[\s-]+(?=r)/g, 'anti')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/** Palavras que identificam um item do catálogo pelo nome. */
export function itemNameWords(name: string): string[] {
  return commercialWords(name).filter((word) => word.length >= 3 && !NAME_CONNECTIVES.has(word));
}

/**
 * Palavras que só dão nome à dimensão ("porte pequeno"): o cliente diz
 * "cachorro pequeno" e continua pedindo o mesmo item.
 */
const ATTRIBUTE_LABELS = ['porte', 'tamanho'];

/**
 * Palavras que o texto precisa trazer para citar o item. O nome da dimensão é
 * dispensável quando sobram ao menos duas palavras; com uma só ("Banho tamanho
 * G" vira "banho"), ele continua obrigatório.
 */
export function withoutAttributeLabel(words: readonly string[]): string[] {
  const rest = words.filter((word) => !ATTRIBUTE_LABELS.includes(word));
  return rest.length >= 2 ? rest : [...words];
}

/** Nome da dimensão que falta para escolher entre os itens; `null` sem dimensão comum. */
export function missingAttribute(text: string, items: readonly NamedItem[]): string | null {
  const said = new Set(commercialWords(text));
  for (const attribute of ATTRIBUTE_LABELS) {
    const values = items.map((item) => {
      const words = commercialWords(item.name);
      const index = words.indexOf(attribute);
      return index < 0 ? undefined : words[index + 1];
    });
    if (
      new Set(values).size >= 2 &&
      values.every((value) => value !== undefined && !said.has(value))
    ) {
      return attribute;
    }
  }
  return null;
}

const BENEFICIARY_PATTERN =
  /\b(?:(?:pra|para|pro)(?:\s+(?:o|a|um|uma|meu|minha))?|(?:do|da|de)\s+(?:meu|minha))\s+([\p{L}]+)/gu;

/** Para quem é o pedido: "cachorro" em "banho pra um cachorro pequeno". */
export function beneficiaryWords(text: string): string[] {
  return [...commercialWords(text).join(' ').matchAll(BENEFICIARY_PATTERN)].map(
    (match) => match[1]!,
  );
}

/** Palavras de um pedido de preço sem assunto próprio, como "e aí, quanto custa?". */
const NEUTRAL_QUESTION_WORD =
  /^(?:e|ai|oi|ola|entao|me|diz|fala|passa|qual|quais|o|a|os|as|um|uma|eh|e|fica|ficou|ficar|foi|era|vai|sai|saiu|sair|seria|ficaria|quanto|qto|qnto|qnt|qt|tb|tbm|tambem|msm|aqui|ta|blz|normal|comum|custa|custam|custo|preco|precos|valor|valores|orcamento|isso|ele|dele|desse|nesse|so|mesmo|mais|ou|menos|por|favor|pf|pfv|gostaria|queria|quero|saber|ter|ideia|de|do|da|pode|poderia|informar|vc|voce|vcs|voces|tudo|bem|bom|boa|dia|tarde|noite|cabeca|faz|fazem|tem|oferece|oferecem)$/;

export function isNeutralQuestionWord(word: string): boolean {
  return NEUTRAL_QUESTION_WORD.test(word);
}

/**
 * O texto só tem o pedido de preço, os itens e para quem é ("pra um cachorro").
 * O escopo do item não conta: "não inclui tosa" cita outro serviço.
 */
export function asksOnlyFor(text: string, items: readonly NamedItem[]): boolean {
  const known = new Set([
    ...items.flatMap((item) => commercialWords(item.name)),
    ...beneficiaryWords(text),
    ...['pra', 'para', 'pro', 'meu', 'minha'],
  ]);
  return commercialWords(text).every((word) => known.has(word) || isNeutralQuestionWord(word));
}

const SCOPE_EXCLUSION_WORDS = ['nao', 'sem', 'exceto', 'menos', 'nem', 'fora', 'parte'];

/** Palavras do escopo que o item inclui; a frase "não inclui tosa" fica de fora. */
export function includedScopeWords(scope: string): string[] {
  return scope
    .split(/[.;\n]/u)
    .map(commercialWords)
    .filter((words) => !words.some((word) => SCOPE_EXCLUSION_WORDS.includes(word)))
    .flat();
}

export function sameWord(left: string, right: string): boolean {
  if (left === right) return true;
  return left.length >= 5 && right.length >= 5 && left.slice(0, 5) === right.slice(0, 5);
}

/** Item de transporte pelo nome: "Leva e traz", "Busca e entrega", "Táxi dog". */
const TRANSPORT_ITEM_PATTERN =
  /\b(?:lev\w+ e (?:tra[sz]\w*|busc\w+)|busc\w+ e (?:lev\w+|entreg\w+)|tele ?busca|transporte|delivery|entregas?|frete|taxi)\b/;
/** Como o cliente pede o transporte sem dizer o nome publicado. */
const TRANSPORT_REQUEST_PATTERN =
  /\b(?:busc(?:a|am|ar|ando|amos)|busquem?|lev(?:a|am|ar|ando|arem)|tra(?:z|zem|zer|gam?)|peg(?:a|am|ar|ando)|peguem?|retir(?:a|am|ar|ada)|entreg\w+|delivery|transport\w+|taxi|motoboy|domicilio|casa)\b/;

export function isTransportItem(item: NamedItem): boolean {
  return TRANSPORT_ITEM_PATTERN.test(commercialWords(item.name).join(' '));
}

function asksForTransport(words: readonly string[], item: NamedItem): boolean {
  return isTransportItem(item) && TRANSPORT_REQUEST_PATTERN.test(words.join(' '));
}

/**
 * Itens ligados à conversa, os mais próximos da mensagem atual primeiro. Basta
 * uma palavra do nome: quem pergunta "quanto é o banho?" precisa que a IA veja
 * todos os banhos para dizer o preço ou perguntar o porte. O transporte também
 * vale por sinônimo: "vocês buscam em casa?" pede o "Leva e traz".
 */
export function relatedItems<T extends NamedItem>(
  catalog: readonly T[],
  currentTurn: string,
  conversation: string,
): T[] {
  const turnWords = commercialWords(currentTurn);
  const conversationWords = commercialWords(conversation);
  return catalog
    .map((item) => {
      const words = commercialWords(item.name).filter(
        (word) =>
          (word.length >= 3 || /\d/u.test(word)) &&
          !NAME_CONNECTIVES.has(word) &&
          !ATTRIBUTE_LABELS.includes(word),
      );
      const hits = (said: readonly string[]) =>
        words.filter((word) => said.some((other) => sameWord(word, other))).length ||
        Number(asksForTransport(said, item));
      return { item, now: hits(turnWords), before: hits(conversationWords) };
    })
    .filter(({ now, before }) => now + before > 0)
    .sort((left, right) => right.now - left.now || right.before - left.before)
    .map(({ item }) => item);
}

/**
 * Entre os itens citados no texto, o único que contém todos os outros: "banho e
 * tosa porte grande" também contém as palavras de "Banho porte grande", mas o
 * pedido é de um item só. Se sobra no texto uma palavra do item menor depois de
 * descontado o maior ("o banho e o banho e tosa"), ou se há exclusão ("sem
 * tosa"), o pedido é ambíguo e o retorno é `null`.
 */
export function mostSpecificItem<T extends NamedItem>(text: string, named: readonly T[]): T | null {
  if (named.length === 1) return named[0]!;
  if (named.length === 0) return null;
  const words = commercialWords(text);
  if (EXCLUSION_PATTERN.test(words.join(' '))) return null;
  const [largest, ...others] = [...named].sort(
    (left, right) => itemNameWords(right.name).length - itemNameWords(left.name).length,
  );
  const leftover = [...words];
  for (const word of itemNameWords(largest!.name)) {
    const index = leftover.indexOf(word);
    if (index >= 0) leftover.splice(index, 1);
  }
  const largestWords = new Set(itemNameWords(largest!.name));
  const covered = others.every((item) => {
    const itemWords = itemNameWords(item.name);
    return (
      itemWords.length < largestWords.size &&
      itemWords.every((word) => largestWords.has(word) && !leftover.includes(word))
    );
  });
  return covered ? largest! : null;
}
