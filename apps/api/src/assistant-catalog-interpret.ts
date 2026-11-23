import { z } from 'zod';

/** Rascunho de serviço lido da frase do dono. Nunca é gravado por esta rota. */
export const catalogInterpretSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    type: z.enum(['SERVICE', 'PRODUCT']),
    priceCents: z.number().int().min(100).max(100_000_000).nullable(),
    unit: z.enum(['UNSPECIFIED', 'SESSION', 'UNIT', 'COURSE']),
  })
  .strict();

export type CatalogInterpret = z.infer<typeof catalogInterpretSchema>;
export type CatalogInterpretSource = 'ai' | 'fallback';

/**
 * Valores em reais citados na frase do dono, em centavos. Só entra número com
 * marca de dinheiro ("R$ 150", "150,00", "150 reais", "150R$") ou depois de
 * "por" — idade, dias e quantidades não viram preço.
 */
export function pricesInText(text: string): number[] {
  const found = new Set<number>();
  const number = '(\\d{1,3}(?:\\.\\d{3})+|\\d{1,7})';
  const fraction = '(?:,(\\d{1,2}))?';
  const add = (raw: string | undefined, cents: string | undefined) => {
    if (!raw) return;
    const value = Number(raw.replace(/\./g, '')) * 100 + Number(cents ?? 0);
    if (Number.isSafeInteger(value)) found.add(value);
  };
  const patterns = [
    new RegExp(`r\\$\\s*${number}${fraction}`, 'giu'),
    new RegExp(`${number}${fraction}\\s*(?:reais|real)\\b`, 'giu'),
    new RegExp(`${number}${fraction}\\s*r\\$`, 'giu'),
    new RegExp(`(?:por|a partir de|custa|valor de)\\s*(?:r\\$\\s*)?${number}${fraction}`, 'giu'),
    new RegExp(`(?:^|\\s)${number},(\\d{2})(?=\\s|$|[.,;!?])`, 'giu'),
  ];
  for (const pattern of patterns)
    for (const match of text.matchAll(pattern)) add(match[1], match[2]);
  return [...found];
}

/** Mantém o preço do modelo apenas quando ele foi escrito pelo dono. */
export function priceFromOwnerText(text: string, priceCents: number | null): number | null {
  if (priceCents === null) return null;
  return pricesInText(text).includes(priceCents) ? priceCents : null;
}

const examplePattern =
  /(?:estou fazendo|passamos a oferecer|oferecemos|comecei a vender|vendo|temos|fa[çc]o)\s+(.+?)\s+(?:por|a partir de|a)\s*(?:r\$\s*)?(\d{1,6})(?:[,.](\d{2}))?\s*(?:r\$)?(?:\s*(?:por\s+)?(sess[aã]o|unidade|curso))?\.?$/iu;
const genericPattern =
  /^(.+?)\s+(?:por|a partir de)\s*(?:r\$\s*)?(\d{1,6})(?:[,.](\d{2}))?\s*(?:r\$|reais)?(?:\s*(?:por\s+)?(sess[aã]o|unidade|curso))?\.?$/iu;

/**
 * Leitura local da frase, sem IA. É a rede de segurança quando o modelo não
 * está configurado, falha ou demora.
 */
export function readCatalogExample(text: string): CatalogInterpret | null {
  const cleaned = text.trim();
  const match = cleaned.match(examplePattern) ?? cleaned.match(genericPattern);
  if (!match) return null;
  const name = match[1]?.trim() ?? '';
  const priceCents = Number(match[2]) * 100 + Number(match[3] ?? 0);
  if (
    !/^[\p{L}\p{N} .,&/()-]{2,100}$/u.test(name) ||
    priceCents < 100 ||
    priceCents > 100_000_000
  )
    return null;
  return {
    name,
    type: 'SERVICE',
    priceCents,
    unit: match[4]
      ? /sess/iu.test(match[4])
        ? 'SESSION'
        : /curso/iu.test(match[4])
          ? 'COURSE'
          : 'UNIT'
      : 'UNSPECIFIED',
  };
}
