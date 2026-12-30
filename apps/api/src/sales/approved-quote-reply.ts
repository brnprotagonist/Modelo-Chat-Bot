import type { ContextPack } from './contracts.js';
import {
  customerCountDiffers,
  quantityFromText,
  usableApprovedQuote,
} from './price-authorization.js';
import { CLOSE_SALE_QUESTION } from './sale-next-step.js';

const connectives = new Set([
  'a',
  'o',
  'as',
  'os',
  'de',
  'da',
  'das',
  'do',
  'dos',
  'em',
  'na',
  'nas',
  'no',
  'nos',
  'para',
  'por',
  'com',
  'e',
  'ou',
  'ao',
]);

/**
 * Moldura da pergunta de preço: essas palavras não identificam outro assunto.
 * Qualquer palavra de conteúdo fora delas e do item orçado ("laudo") é um
 * segundo assunto, que o orçamento enviado não pode responder sozinho.
 */
const questionStopwords = new Set([
  'qual',
  'quais',
  'quanto',
  'qto',
  'qnto',
  'quantos',
  'quantas',
  'quanta',
  'foi',
  'foram',
  'fica',
  'ficam',
  'ficou',
  'ficaram',
  'ficaria',
  'ficariam',
  'esta',
  'estao',
  'sao',
  'ser',
  'seria',
  'sera',
  'sai',
  'saiu',
  'sair',
  'sairia',
  'custa',
  'custam',
  'custaria',
  'custo',
  'cobra',
  'cobram',
  'cobrar',
  'paga',
  'pagar',
  'pagaria',
  'informa',
  'informar',
  'confirma',
  'confirmar',
  'confirmando',
  'confirmou',
  'confirmacao',
  'lembrando',
  'lembrar',
  'relembrando',
  'checando',
  'conferindo',
  'revisando',
  'real',
  'reais',
  'brl',
  'pra',
  'valor',
  'valores',
  'preco',
  'precos',
  'orcamento',
  'orcamentos',
  'mesmo',
  'mesma',
  'mais',
  'menos',
  'um',
  'uma',
  'uns',
  'umas',
  'me',
  'manda',
  'mandar',
  'passa',
  'passar',
  'diz',
  'saber',
  'sabe',
  'seria',
  'sera',
  'eh',
  'ai',
  'entao',
  'tudo',
  'bem',
  'sobre',
  'desse',
  'dessa',
  'dele',
  'dela',
  'eu',
  'voce',
  'voces',
  'vc',
  'vcs',
  'tem',
  'teria',
  'teriam',
  'queria',
  'quero',
  'gostaria',
  'poderia',
  'pode',
  'favor',
  'pf',
  'pfv',
  'agora',
  'tambem',
  'ainda',
  'certo',
  'certa',
  'exato',
  'exata',
  'total',
  'todos',
  'todas',
  'cada',
  'dia',
  'hoje',
  'ontem',
  'amanha',
]);

/** Unidade de quantidade que acompanha o número e não é outro assunto. */
const quantityWords = new Set([
  'funcionario',
  'funcionarios',
  'funcionaria',
  'funcionarias',
  'colaborador',
  'colaboradores',
  'colaboradora',
  'colaboradoras',
  'participante',
  'participantes',
  'pessoa',
  'pessoas',
  'aluno',
  'alunos',
  'aluna',
  'alunas',
  'unidade',
  'unidades',
  'item',
  'itens',
  'peca',
  'pecas',
  'cabeca',
  'cabecas',
  'vida',
  'vidas',
  'turma',
  'turmas',
  'sala',
  'salas',
  'quarto',
  'quartos',
  'andar',
  'andares',
]);

function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function mentionsOtherSubject(
  questionWords: readonly string[],
  itemWords: readonly string[],
): boolean {
  const itemSet = new Set(itemWords);
  return questionWords.some((word) => {
    if (itemSet.has(word) || connectives.has(word)) return false;
    if (questionStopwords.has(word) || quantityWords.has(word)) return false;
    if (/^\d+$/u.test(word)) return false;
    return word.length >= 3;
  });
}

/**
 * Formas de nomear o item do orçamento: o nome completo, o nome sem o
 * qualificador entre parênteses e o próprio qualificador. "PGR (Programa de
 * Gerenciamento de Riscos)" responde a "PGR"; um qualificador diferente
 * ("NR-35" e "NR-10") continua não casando.
 */
function itemNameVariants(value: string | null | undefined): string[][] {
  const text = value ?? '';
  const qualifiers = [...text.matchAll(/\(([^)]*)\)/g)].map((match) => match[1] ?? '');
  return [text, text.replace(/\([^)]*\)/g, ' '), ...qualifiers]
    .map((variant) => words(variant).filter((word) => !connectives.has(word)))
    .filter((variant) => variant.length > 0);
}

/**
 * Resposta com o orçamento que o dono enviou pelo painel (#461), sem segunda
 * inferência. Vale quando a pergunta de preço cita o item orçado, com todas as
 * palavras dele ("treinamento nr 35" não casa com "treinamento nr 10"), ou não
 * cita item algum — desde que o escopo seja o mesmo: nenhuma quantidade
 * diferente da orçada e nenhum segundo assunto ("e o laudo, quanto?").
 * Pergunta de outro item, quantidade nova, orçamento vencido ou ausente
 * devolve `null`, e o fallback segue o caminho de sempre.
 */
export function approvedQuoteReply(
  context: ContextPack,
  question: { text: string; bare: boolean },
): string | null {
  const quote = usableApprovedQuote(context);
  if (!quote) return null;
  const questionWords = words(question.text);
  const asked = new Set(questionWords);
  const namedVariant = itemNameVariants(quote.item).find((variant) =>
    variant.every((word) => asked.has(word)),
  );
  const namesItem = namedVariant !== undefined;
  const itemWords =
    namedVariant ?? words(quote.item ?? '').filter((word) => !connectives.has(word));
  if (!namesItem && !question.bare) return null;
  // A pergunta mudou a quantidade orçada: repetir o valor antigo seria
  // responder outro escopo (jornada de 09/12/2026). Qualquer número que o
  // cliente escreveu e possa ser contagem conta, inclusive "somos 80
  // funcionários"; só dinheiro, data, hora, prazo, parcela e porcentagem ficam
  // de fora (revisão de 11/12/2026).
  if (customerCountDiffers(question.text, quantityFromText(quote.quantity))) {
    return null;
  }
  // O orçamento responde um item. Outro assunto citado na mesma pergunta fica
  // com o dono, em vez de ser ignorado em silêncio.
  if (namesItem && mentionsOtherSubject(questionWords, itemWords)) return null;
  const value = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    quote.amountCents / 100,
  );
  const conditions = quote.conditions?.trim();
  return [`O orçamento que te enviamos ficou em ${value}.`, conditions, CLOSE_SALE_QUESTION]
    .filter(Boolean)
    .join(' ');
}
