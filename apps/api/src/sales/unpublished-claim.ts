import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { handoffFor } from './customer-reason.js';
import { currentCustomerTurnText } from './price-authorization.js';
import { withoutConnective } from './reply-connective.js';
import { plain } from './scheduling-question.js';
import { sentencesOf } from './unconfirmed-time.js';

const RESCHEDULE = String.raw`(?:(?:remarc|reagend|desmarc|cancel)\w*|(?:troc|mud|adi|alter)\w*\s+(?:(?:de|d?[oa]|seu|sua|meu|minha)\s+)*(?:dia|data|horario|hora)\b)`;
const FREE = String.raw`(?:sem (?:nenhum )?custo|gratis|gratuit[oa]|de graca)`;
const FEE = String.raw`(?:taxas?|multas?|cobra(?:mos|m|r)?|custa|pag(?:a|ar|am) nada|${FREE})`;
/** Perto de "remarcar" ou "cancelar", mostra que o dono escreveu a regra. */
const RULE = String.raw`(?:taxas?|multas?|custos?|cobr\w+|gratis|gratuit\w+|graca|livre|devol\w+|reten\w+|reembols\w+|sinal|anteced\w+|prazo|r\$|\d+\s*(?:%|h\b|horas?|dias?))`;
const SHORT_LEAD = String.raw`^\W*(?:(?:infelizmente|a gente|aqui)\s+)*(?:nao\s+)?`;

interface Topic {
  /** Completa "Sobre ..., a equipe confirma com você." */
  label: string;
  asked: RegExp;
  /** A oração diz sozinha de que assunto fala. */
  named: RegExp;
  /** A oração só fala do assunto porque o cliente perguntou por ele. */
  answer: RegExp;
  /** O dono escreveu sobre o assunto: a trava não vale para a empresa. */
  published: RegExp;
}

/**
 * Só os assuntos em que o modelo inventou um fato num teste real. Pagamento, área
 * de entrega e feriado ficam com a instrução da Eve: a resposta certa se deduz do
 * que o dono publicou, e uma trava recusaria fato verdadeiro.
 */
const TOPICS: readonly Topic[] = [
  {
    label: 'estacionamento',
    asked:
      /\bestacion\w*|\b(?:manobrista|valet)\b|\b(?:par(?:ar|o)|deix(?:ar|o)|vagas?)\b[^.!?\n]{0,25}\b(?:carros?|motos?|veiculos?)\b/,
    named: /\bestacion\w*|\b(?:manobrista|valet)\b/,
    answer: new RegExp(
      [
        String.raw`\b(?:parar|parada|parando|encostar|vagas?)\b.{0,40}\b(?:rua|frente|porta|calcada|avenida|volta|perto|proxim\w+|carros?|motos?)\b`,
        String.raw`\b(?:achar|encontrar) vagas?\b`,
        String.raw`${SHORT_LEAD}(?:temos|tem|tenho|ha)(?:\s+(?:sim|nao|proprio))*\W*$`,
      ].join('|'),
    ),
    published:
      /\bestacion|\b(?:manobrista|valet)\b|\b(?:vagas?|parar|deixar)\b.{0,40}\b(?:carros?|motos?|veiculos?|rua|frente)\b/,
  },
  {
    label: 'taxa',
    asked: new RegExp(
      String.raw`\b${FEE}\b[^.!?\n]{0,60}\b${RESCHEDULE}|\b${RESCHEDULE}[^.!?\n]{0,60}\b${FEE}\b`,
    ),
    named: new RegExp(String.raw`\b${FEE}\b.*\b${RESCHEDULE}|\b${RESCHEDULE}.*\b${FEE}\b`),
    answer: new RegExp(
      [
        String.raw`\b(?:taxas?|multas?)\b(?!\s+(?:d[eao]|pr[ao]|para)\s)`,
        String.raw`${SHORT_LEAD}(?:cobra(?:mos)?|temos|tem|paga)(?:\s+(?:sim|nao|nada))*\W*$`,
        String.raw`^\W*(?:(?:nao|eh|sai|totalmente)\s+)*${FREE}\W*$`,
      ].join('|'),
    ),
    published: new RegExp(
      String.raw`\b${RESCHEDULE}[\s\S]{0,200}?${RULE}|\b${RULE}[\s\S]{0,200}?\b${RESCHEDULE}`,
    ),
  },
];

/** Sem um destes sinais a oração só cita o assunto ("Sobre estacionamento,"). */
const ASSERTS_PATTERN =
  /\b(?:nao|sem|temos|tem|tenho|tera|ha|existe\w*|possu\w+|conta\w*|oferec\w+|fica\w*|eh|sao|pod\w+|da|cobra\w*|gratis|gratuit\w*|graca|proprio|zero)\b/;
/** "Preciso confirmar", "não sei se tem", "quem define é a equipe". */
const DEFERS_PATTERN = new RegExp(
  [
    String.raw`\bconfirm\w*\b(?!\s+que\b)|\b(?:verific|inform|pergunt)\w*|\b(?:certeza|duvida|depende|talvez)\b`,
    String.raw`\bnao\s+(?:sei|encontrei|achei|consta|tenho\s+(?:ess[ae]|isso|como|nada))\b`,
    String.raw`\b(?:vou|vamos|preciso|deixa eu)\s+(?:\w+\s+)?(?:ver|checar|conferir|saber|consultar)\b`,
    String.raw`\bse\s+(?:(?:a gente|a loja|aqui|voces?|ja)\s+)?(?:tem|temos|ha|existe|cobra\w*|paga)\b`,
    String.raw`\b(?:com|eh|pr[ao]|para)\s+(?:[ao]\s+)?(?:equipe|responsavel|don[oa])\b`,
  ].join('|'),
);
const TEAM_CONFIRMS_PATTERN =
  /\b(?:equipe|responsavel|don[oa]|vou|vamos|preciso)\b.{0,40}\b(?:confirm|verific)(?!\w*\s+que\b)/;
const PRICE_PATTERN = /r\$\s*\d|\b\d+\s*reais\b/;

/** Sem acento, "é" ficaria igual à conjunção "e". */
function normalized(text: string): string {
  return plain(text.normalize('NFC').replace(/(?<!\p{L})é(?!\p{L})/giu, 'eh'));
}

function clausesOf(sentence: string): string[] {
  return sentence.split(/(?<=[,;:–—])\s+|\s+(?=(?:e|mas|porém)\s)/u);
}

/** Texto do dono no Context Pack, sem a conversa nem as regras do Motor. */
function publishedText(context: ContextPack): string {
  const structured = [
    context.company_configuration,
    context.approved_catalog,
    context.simulation,
    context.approved_quote,
    context.assistant_profile,
  ].map((source) => JSON.stringify(source ?? null).replaceAll(String.raw`\n`, '\n'));
  return normalized([context.playbook.runtime_content, ...structured].join('\n\n'));
}

/** Posições das orações que afirmam ou negam algo sobre o assunto. */
function claimsIn(sentence: string, topic: Topic, asked: boolean): number[] {
  return clausesOf(sentence).flatMap((clause, index) => {
    const text = normalized(clause);
    if (text.includes('?') || DEFERS_PATTERN.test(text) || !ASSERTS_PATTERN.test(text)) return [];
    return topic.named.test(text) || (asked && topic.answer.test(text)) ? [index] : [];
  });
}

/**
 * O que chega depois de a IA deixar o assunto com a equipe é a resposta do dono:
 * a IA pode repeti-la.
 */
function ownerAnswered({ recent_messages: messages }: ContextPack, topic: Topic): boolean {
  let asked = false;
  let deferred = false;
  for (const { direction, body } of messages) {
    const text = normalized(body ?? '');
    if (direction === 'INBOUND') {
      asked ||= topic.asked.test(text);
    } else if (deferred) {
      if (sentencesOf(body ?? '').some((sentence) => claimsIn(sentence, topic, true).length > 0)) {
        return true;
      }
    } else {
      deferred = asked && DEFERS_PATTERN.test(text);
    }
  }
  return false;
}

/** O que a frase ainda diz sem a oração inventada: preço, fato publicado ou pergunta. */
function restOf(sentence: string, claims: readonly number[], published: string): string {
  const kept = clausesOf(sentence).filter((clause, index) => {
    if (claims.includes(index)) return false;
    const text = normalized(clause);
    if (PRICE_PATTERN.test(text)) return true;
    if ((text.match(/\p{L}{2,}/gu) ?? []).length < 3) return false;
    if (text.includes('?')) return true;
    const words = text.match(/\p{L}{5,}/gu) ?? [];
    return index < claims[0]! && words.some((word) => published.includes(word));
  });
  const rest = kept.join(' ').replace(/[\s,;:–—]+$/u, '');
  return rest && withoutConnective(rest).replace(/[\p{L}\p{N}]$/u, '$&.');
}

const waitingFor = ({ label }: Topic) => `Sobre ${label}, a equipe confirma com você.`;

function customerAsks(topic: Topic, context: ContextPack): boolean {
  return topic.asked.test(normalized(currentCustomerTurnText(context)));
}

function isUnpublished(topic: Topic, context: ContextPack): boolean {
  return !topic.published.test(publishedText(context)) && !ownerAnswered(context, topic);
}

function withoutClaimsAbout(
  decision: SalesTurnDecision,
  topic: Topic,
  context: ContextPack,
): SalesTurnDecision {
  const asked = customerAsks(topic, context);
  const claims = (sentence: string) => claimsIn(sentence, topic, asked);
  const isClaimed = (part: string) => sentencesOf(part).some((text) => claims(text).length > 0);
  if (!decision.reply_parts.some(isClaimed) || !isUnpublished(topic, context)) return decision;

  console.warn(
    JSON.stringify({ event: 'sales_decision_unpublished_claim_removed', topic: topic.label }),
  );
  const published = publishedText(context);
  let unanswered = asked;
  const kept = decision.reply_parts
    .map((part) => {
      if (!isClaimed(part)) return part;
      return sentencesOf(part)
        .flatMap((sentence) => {
          const found = claims(sentence);
          if (found.length === 0) return sentence;
          const reply = [restOf(sentence, found, published), unanswered ? waitingFor(topic) : ''];
          unanswered = false;
          return reply;
        })
        .filter(Boolean)
        .join(' ');
    })
    .filter(Boolean);
  return { ...decision, reply_parts: kept.length > 0 ? kept : [waitingFor(topic)] };
}

/**
 * Resposta sem a frase que inventa um fato da empresa. O resto sai como o modelo
 * escreveu; quem perguntou pelo assunto lê que a equipe confirma.
 */
export function withoutUnpublishedClaims(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  return TOPICS.reduce((current, topic) => withoutClaimsAbout(current, topic, context), decision);
}

/**
 * A resposta deixou o assunto com a equipe: o dono recebe a pergunta numa
 * Pendência leve, e a fala não muda. Outra ação do turno (orçamento, agenda ou
 * Handoff) já leva a conversa ao dono e continua valendo.
 */
export function withUnpublishedQuestionForOwner(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (
    !['REPLY_ONLY', 'NONE'].includes(decision.proposed_action) ||
    decision.handoff.requested ||
    decision.agendaAction ||
    decision.quote_request
  ) {
    return decision;
  }
  const reply = decision.reply_parts.join('\n');
  const teamConfirms = sentencesOf(reply).some((sentence) =>
    TEAM_CONFIRMS_PATTERN.test(normalized(sentence)),
  );
  const topic = TOPICS.find(
    (candidate) =>
      reply.includes(waitingFor(candidate)) ||
      (teamConfirms && customerAsks(candidate, context) && isUnpublished(candidate, context)),
  );
  if (!topic) return decision;
  return {
    ...handoffFor(decision, 'UNANSWERED_QUESTION', `Cliente perguntou sobre ${topic.label}`),
    // `CONFLICT` abriria o bloqueio que cala a IA.
    knowledge_status: 'GAP',
  };
}
