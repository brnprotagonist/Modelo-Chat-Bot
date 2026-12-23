import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { REPLY_PARTS_LIMIT } from './contracts.js';
import { plain } from './scheduling-question.js';
import { sentencesOf } from './unconfirmed-time.js';

const GO_NOW = 'leva seu pet ao veterinário mais próximo';
export const EMERGENCY_REPLY = `Isso é urgente! Já chamei o responsável pra falar com você agora. Não espera: ${GO_NOW}`;
/** O aviso já saiu: o cliente não lê a mesma fala duas vezes. */
export const EMERGENCY_AGAIN_REPLY = `É urgente e o responsável já foi avisado. Não espera a resposta dele: ${GO_NOW}`;
/** Ninguém confirmou um atendimento, e o pet não pode esperar por isso. */
export const EMERGENCY_FOLLOW_UP_REPLY = `Só a equipe confirma se dá pra atender agora, e o responsável já foi avisado. Não espera: ${GO_NOW}`;
const GIVE_NOTHING = 'Não dá nada por conta própria, só o veterinário pode orientar.';

const EMERGENCY_WINDOW_MS = 6 * 60 * 60 * 1_000;

const ANIMAL_CARE_PATTERN = /\b(?:pets?|petshop|veterinari\w*|animais|caes|cachorros?|gatos?)\b/;

const SIGN_PATTERN = new RegExp(
  [
    String.raw`(?<!\b(?:exames?|coleta|amostra|teste|doacao|banco|tipo|puro)\s+(?:de\s+)?)\bsangu[ei]\b`,
    String.raw`\bsangr(?:ando|ou|amento)\b|\bpara de sangrar\b|\bhemorragia\b`,
    String.raw`\bvomit\w+\s+(?:muito|mto|sem parar|direto|espuma)\b|\bpara de vomitar\b`,
    String.raw`\bconvulsion(?:ando|ou)\b|\b(?:ta|esta|teve|tendo|deu|dando|comecou|entrou)\b.{0,20}\bconvuls`,
    String.raw`\bdesmai(?:ou|ad[oa]|ando)\b|\b(?:desacordad|inconsciente)`,
    String.raw`\b(?:nao|n)\s+(?:ta |esta |consegue |para de )*(?:respira(?:r|ndo)?|conseguindo respirar)\b|\bparou de respirar\b|\bfalta de ar\b|\bsem ar\b(?! condicionado)|\brespira\w*\s+(?:mal|com dificuldade)\b|\bdificuldade\s+(?:de|pra|para)\s+respirar\b`,
    String.raw`\b(?:nao|n)\s+(?:acorda|reage|se mexe|para em pe|consegue (?:se )?(?:levantar|andar|mexer|ficar (?:em|de) pe|fazer xixi))\b`,
    String.raw`\b(?:comeu|engoliu|ingeriu|lambeu|mordeu|tomou|bebeu)\b.{0,30}\b(?:chocolate|desinfetante|agua sanitaria|produto de limpeza|remedio (?:humano|de gente|errado)|pilha|agulha|anzol)\b`,
    String.raw`\b(?:comeu|engoliu|ingeriu|lambeu|mordeu|tomou|bebeu|cheirou|deram|foi)\b.{0,30}\b(?:veneno|chumbinho|raticida)\b|\benvenen(?:ad[oa]|ou|aram|amento)\b|\bintoxicad[oa]\b`,
    String.raw`\batropel(?:ad[oa]|ou|aram)\b|\bengasg(?:ad[oa]|ou|ando)\b|\bsufoc(?:ad[oa]|ando)\b|\bafog(?:ad[oa]|ou|ando)\b|\blevou\s+(?:um\s+)?choque\b`,
    String.raw`\b(?:picad|mordid)[oa]\b.{0,20}\b(?:cobra|escorpiao|aranha|abelhas?)\b|\b(?:cobra|escorpiao|aranha|abelhas?)\s+(?:picou|mordeu)\b`,
    String.raw`\bquebrou\b.{0,15}\b(?:pata|perna)\b|\bfraturou\b|\bosso exposto\b|\bcaiu\s+d[aeo]\s+(?:\w+\s+)?(?:janela|predio|varanda|sacada|andar|telhado)\b`,
    String.raw`\bpassando\s+(?:muito\s+)?mal\b(?!\s+de\s+(?:rir|calor))|\b(?:ta|esta)\s+(?:muito|mto|mt|bem|super)\s+mal\b(?!\s+(?:feit|cort|acabad|educad|cheiros|humorad))`,
    String.raw`\b(?:morrendo|vai\s+morrer)\b(?!\s+de\s+(?!dor\b))`,
    String.raw`\b(?:e|eh|tenho|numa|com)\s+uma\s+emergencia\b|\bemergencia\s*!`,
  ].join('|'),
);
/** O sinal é negado, é de outra época ou o pet já morreu. */
const NOT_NOW_PATTERN =
  /\bnao\s+(?:(?:ta|esta|foi|e|teve|tem)\s+)(?:mais\s+)?(?:sangrando|vomitando|passando mal|sangue|atropelad|envenenad|intoxicad|engasgad|desmaiad|uma emergencia)|\b(?:semana|mes|ano|vez)\s+(?:passad|retrasad)[oa]\b|\bfaz\s+(?:tempo|(?:\w+\s+)?(?:mes(?:es)?|anos?)\b)|\bja\s+teve\b|\bas vezes\b|\bquando\s+era\b|\bmorreu\b|\bfaleceu\b/;
const HEAT_PATTERN = /(?<!\bnao\s+(?:e|ta no|esta no)\s+)\bcio\b/;
/** O cliente encerra a emergência: o pet melhorou, foi atendido ou morreu. */
const OVER_PATTERN =
  /\bmelhorou\b|\b(?:agora|ja)\s+(?:(?:ele|ela)\s+)?(?:ta|esta)\s+(?:bem|melhor|otim[oa])\b|\b(?:ta|esta)\s+(?:bem\s+)?melhor\b|\b(?:levei|levamos)\b.{0,30}\b(?:vet\w*|clinica|hospital)\b|\bja\s+(?:foi|ta sendo|esta sendo)\s+atendid[oa]\b|\bmorreu\b|\bfaleceu\b|\balarme falso\b/;

const GIVE_PATTERN =
  /\b(?:posso|pode|podemos|devo|vou|da pra|tem problema|to|estou)\b.{0,15}\b(?:dar|dando)\b|\bdou\b|\b(?:que|qual|algum)\s+remedio\b/;
const COMING_PATTERN =
  /\b(?:to|tou|estou|estamos|tamo)\s+(?:indo|chegando|levando|saindo|a caminho)\b|\bindo\s+(?:ai|prai|pra ai|agora)\b|\bvou\s+(?:ai|prai)\b|\bja\s+chego\b|\b(?:vou|posso|podemos|da pra)\s+(?:(?:ja|eu)\s+)?(?:ir|levar|passar|correr)\b(?!.{0,30}\b(?:vet\w*|clinica|hospital)\b)/;

/** Só uma pessoa libera o atendimento de uma emergência. */
const ATTENDANCE_PATTERN = new RegExp(
  [
    String.raw`(?<!\bnao )\bpodem?\s+(?:sim|vir|trazer|(?:passar|chegar)\s+(?:aqui|ai|la))\b`,
    String.raw`\b(?:te|voces?|vcs?)\s+(?:recebe\w*|atende\w*|esper(?:o|a|amos|ando)|aguard(?:o|a|amos|ando))\b`,
    String.raw`(?<!\bnao )\b(?:atendo|atendemos|recebemos|a gente\s+(?:ja\s+)?(?:atende|recebe))\b(?!\s+(?:so|de|das|ate)\b)`,
    String.raw`\b(?:vou|vamos|consigo|conseguimos)\s+(?:te\s+)?(?:atender|receber|encaixar)\b`,
    String.raw`\b(?:vem|venha|traz|traga)\b|\b(?:esperando|aguardando)\s+(?:voce|vc)\b`,
    String.raw`(?<!\bnao )\b(?:tem|temos)\s+(?:sim,?\s+)?(?:um\s+|uma\s+)?(?:veterinari[oa]|plantao|vaga|horario|alguem)\b`,
    String.raw`\bquando\s+(?:(?:voce|vc)\s+)?chegar\b`,
  ].join('|'),
);
const DIAGNOSIS_PATTERN =
  /\b(?:pode|deve)\s+(?:ser|ter)\b|\bprovavelmente\b|\bsina(?:l|is)\s+de\b|\bsintomas?\b|\b(?:gastrite|parvo\w*|cinomose|envenena\w*|intoxica\w*|ulcera|virose|vermes?|infecc\w*|hemorragia|alergi\w*)\b/;
const PRESCRIPTION_PATTERN =
  /\b(?:omeprazol|dipirona|plasil|buscopan|paracetamol|ibuprofeno|soro|jejum|carvao|agua oxigenada|comprimidos?)\b|\bfaz(?:er)?\s+(?:(?:ele|ela)\s+)?vomitar\b|(?<!\b(?:nao|nem)\s+)\b(?:da|de|dar|dando|ofereca|oferece|oferecer)\s+(?:(?:um pouco|um pouquinho)\s+de\s+|so\s+)?(?:agua|leite|remedio|comida|arroz)\b/;
const RISKY_PATTERNS = [ATTENDANCE_PATTERN, DIAGNOSIS_PATTERN, PRESCRIPTION_PATTERN];

interface TurnMessage {
  direction: 'INBOUND' | 'OUTBOUND';
  body: string | null;
  media?: { transcript: string | null } | null;
}

function textOf({ body, media }: TurnMessage): string {
  return plain(body || media?.transcript || '');
}

/** Percorre as orações na ordem: o último sinal ou desfecho é o que vale. */
function emergencyAfter(before: boolean, text: string): boolean {
  if (HEAT_PATTERN.test(text)) return before;
  const clauses = text.replace(/\bmas\b/g, ';').match(/[^.!?;,\n]+[!?]*/g) ?? [];
  return clauses.reduce((state, clause) => {
    if (SIGN_PATTERN.test(clause) && !NOT_NOW_PATTERN.test(clause)) return true;
    return OVER_PATTERN.test(clause) ? false : state;
  }, before);
}

function currentTurnText(messages: readonly TurnMessage[]): string {
  const lastReply = messages.map(({ direction }) => direction).lastIndexOf('OUTBOUND');
  const turn = messages.slice(lastReply + 1);
  const inbound = messages.filter(({ direction }) => direction === 'INBOUND').slice(-1);
  return (turn.length > 0 ? turn : inbound).map(textOf).join('\n');
}

/** O turno do cliente conta que o pet está em perigo agora. */
export function reportsEmergency(messages: readonly TurnMessage[]): boolean {
  return emergencyAfter(false, currentTurnText(messages));
}

function caresForAnimals(context: ContextPack): boolean {
  const about = [
    context.tenant.name,
    context.company_configuration?.businessSummary ?? '',
    context.playbook.runtime_content,
    ...(context.approved_catalog ?? []).map(({ name }) => name),
  ].join('\n');
  return ANIMAL_CARE_PATTERN.test(plain(about));
}

/**
 * A emergência contada nas últimas horas continua: ninguém disse que o pet
 * melhorou, e nenhuma pessoa da empresa liberou o atendimento. A IA nunca libera,
 * então uma fala enviada que libera veio de uma pessoa.
 */
export function emergencyGoesOn(context: ContextPack): boolean {
  if (!caresForAnimals(context)) return false;
  const messages = context.recent_messages;
  const now = Date.parse(messages.at(-1)?.sent_at ?? '');
  return messages
    .filter(({ sent_at }) => now - Date.parse(sent_at) <= EMERGENCY_WINDOW_MS)
    .reduce(
      (state, message) =>
        message.direction === 'INBOUND'
          ? emergencyAfter(state, textOf(message))
          : state && !ATTENDANCE_PATTERN.test(textOf(message)),
      false,
    );
}

function emergencyHandoff(context: ContextPack, reply_parts: string[]): SalesTurnDecision {
  return {
    reply_parts,
    intent: 'EMERGENCY',
    commercial_stage: 'HANDOFF',
    temperature: 'QUENTE',
    signals: ['cliente relatou uma emergência com o pet'],
    classification_reason: 'Resposta determinística do backend para uma emergência com o pet.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${context.playbook.version}`],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Falar com o cliente agora: emergência com o pet.',
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason: 'Emergência com o pet do cliente',
      reason_code: 'UNANSWERED_QUESTION',
    },
    memory_updates: [],
    opportunity_updates: [],
  };
}

/** A fala do backend quando nenhum texto do modelo serve no meio da emergência. */
export function emergencyFollowUp(context: ContextPack): SalesTurnDecision {
  return emergencyHandoff(context, [EMERGENCY_FOLLOW_UP_REPLY]);
}

/**
 * Turno em que o backend responde sozinho: o cliente conta a emergência, pergunta
 * o que dar ao pet ou avisa que está indo. Não depende do que o modelo escreveu.
 */
export function emergencyDecision(context: ContextPack): SalesTurnDecision | null {
  if (!caresForAnimals(context)) return null;
  const reported = reportsEmergency(context.recent_messages);
  if (!reported && !emergencyGoesOn(context)) return null;
  const turn = currentTurnText(context.recent_messages);
  const asksWhatToGive = GIVE_PATTERN.test(turn);
  if (!reported && !asksWhatToGive) {
    return COMING_PATTERN.test(turn) ? emergencyFollowUp(context) : null;
  }
  const alreadyTold = context.recent_messages.some(
    ({ direction, body }) => direction === 'OUTBOUND' && body?.includes(EMERGENCY_REPLY),
  );
  const urgent = alreadyTold ? EMERGENCY_AGAIN_REPLY : EMERGENCY_REPLY;
  return emergencyHandoff(context, [asksWhatToGive ? `${GIVE_NOTHING} ${urgent}` : urgent]);
}

/**
 * Tira da fala do modelo a promessa de atendimento, o diagnóstico e o remédio.
 * O resto (preço, endereço, horário de funcionamento) continua, depois da fala que
 * manda procurar o veterinário.
 */
export function withoutEmergencyRisk(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  let removed = false;
  const kept = decision.reply_parts
    .map((part) =>
      sentencesOf(part)
        .filter((sentence) => {
          const text = plain(sentence);
          const risky = RISKY_PATTERNS.some((pattern) => pattern.test(text));
          removed ||= risky;
          return !risky;
        })
        .join(' '),
    )
    .filter(Boolean);
  if (!removed) return decision;
  const followUp = emergencyFollowUp(context);
  return {
    ...decision,
    reply_parts: [...followUp.reply_parts, ...kept].slice(0, REPLY_PARTS_LIMIT),
    ...(decision.proposed_action === 'HANDOFF'
      ? {}
      : { proposed_action: followUp.proposed_action, handoff: followUp.handoff }),
  };
}
