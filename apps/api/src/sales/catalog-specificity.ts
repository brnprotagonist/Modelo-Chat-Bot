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
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/** Palavras que identificam um item do catálogo pelo nome. */
export function itemNameWords(name: string): string[] {
  return commercialWords(name).filter((word) => word.length >= 3 && !NAME_CONNECTIVES.has(word));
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
