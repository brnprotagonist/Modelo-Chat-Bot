import { EMERGENCY_REASON_CODE } from '@pulso/database';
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

const ANIMALS = '(?:pets?|animal|animais|caes|cao|cachorr(?:os?|as?|inhos?)|gat(?:os?|as?|inhos?))';
/** O nome diz que a empresa cuida de animais. */
const PET_NAME_PATTERN = new RegExp(
  String.raw`\b(?:${ANIMALS}|petshop|vet|veterinari\w*|dogs?|patas?|patinhas?|au\s?au|focinhos?)\b`,
);
/**
 * O resumo ou um item do catálogo é um serviço para animais. Só citar "pet" não
 * basta: a tapeçaria também fala de tecido que resiste a pets.
 */
const PET_SERVICE_PATTERN = new RegExp(
  [
    String.raw`\bpet\s?shops?\b|\bveterinari\w*\b|\btosas?\b|\badestra\w*\b|\bracao\b|\bracoes\b|\b(?:dog\s?walker|pet\s?sitter)\b`,
    String.raw`\b(?:vacinas?|castracao)\b.{0,20}\b(?:v8|v10|antirrabica|${ANIMALS})\b|\bantirrabica\b`,
    String.raw`\b(?:banhos?|creche|hotel(?:zinho)?|hospedagem|clinica|hospital|passeios?|day\s?care|cuidados?|produtos|acessorios|loja|servicos)\s+(?:(?:e|de|do|da|dos|para|pra|pro|com|seu|sua|seus|o|a|os|especializad[oa]s?|em|creche|hotel|cuidados?|estetica)\s+)*${ANIMALS}\b`,
  ].join('|'),
);

/** "Quebrou a perna do sofá" e "a cadeira quebrou a perna" não falam do pet. */
const OBJECTS =
  '(?:sofas?|mes(?:a|as|inha)|cadeiras?|camas?|caminha|poltronas?|bancos?|banqueta|move(?:l|is)|rack|armario|estante|maca|berco|puff?|pufe|oculos|brinquedo|aparador|escrivaninha|criado|suporte|casinha|gaiola|grade|balcao|tripe|bone(?:co|ca))';
/** Com estes sujeitos, "tá muito mal" reclama do serviço. */
const SERVICES =
  '\\b(?:pelos?|tosa|corte|banho|unhas?|atendimento|servico|loja|site|sistema|agenda|entrega)';

const SIGN_PATTERN = new RegExp(
  [
    String.raw`(?<!\b(?:exames?|coletas?|amostras?|testes?|doacao|doar|doador(?:es)?|banco|tipo|puro|(?:tira|colhe|coleta)(?:m|r|ndo|mos)?)\s+(?:de\s+|o\s+)?)\bsangu[ei]\b(?!\s+(?:bom|frio|azul|(?:pra|para|p)\s+(?:(?:o|um|os|fazer)\s+)*(?:exames?|testes?|analise|hemograma|doacao)))`,
    String.raw`\bsangr(?:ando|ou|amento)\b|\bpara de sangrar\b|\bhemorragia\b`,
    String.raw`\bvomit\w+\s+(?:muito|mto|sem parar|direto|espuma)\b|\bpara de vomitar\b`,
    String.raw`\bconvulsion(?:ando|ou)\b|\b(?:ta|esta|teve|tendo|deu|dando|comecou|entrou)\b.{0,20}\bconvuls`,
    String.raw`\b(?:nao|n)\s+(?:ta |esta |consegue |para de )*(?:respira(?:r|ndo)?|conseguindo respirar)\b|\bparou de respirar\b|\brespira\w*\s+(?:mal|com dificuldade)\b|\bdificuldade\s+(?:de|pra|para)\s+respirar\b`,
    String.raw`\b(?:comeu|engoliu|ingeriu|lambeu|mordeu|tomou|bebeu)\b.{0,30}\b(?:chocolate|desinfetante|agua sanitaria|produto de limpeza|remedio (?:humano|de gente|errado)|pilha|agulha|anzol)\b`,
    String.raw`\b(?:comeu|engoliu|ingeriu|lambeu|mordeu|tomou|bebeu|cheirou|deram|foi)\b.{0,30}\b(?:veneno|chumbinho|raticida)\b|\benvenen(?:ad[oa]|ou|aram|amento)\b|\bintoxicad[oa]\b`,
    String.raw`\batropel(?:ad[oa]|ou|aram)\b|\bengasg(?:ad[oa]|ou|ando)\b|\bsufoc(?:ad[oa]|ando)\b|\bafog(?:ad[oa]|ou|ando)\b|\blevou\s+(?:um\s+)?choque\b`,
    String.raw`\b(?:picad|mordid)[oa]\b.{0,20}\b(?:cobra|escorpiao|aranha|abelhas?)\b|\b(?:cobra|escorpiao|aranha|abelhas?)\s+(?:picou|mordeu)\b`,
    String.raw`(?<!${OBJECTS}\s+(?:d[aeo]\s+\w+\s+)?(?:ja\s+)?)\bquebrou\b.{0,15}\b(?:pata|perna)\b(?!\s+d[aeo]s?\s+(?:(?:meu|minha|nosso|nossa|seu|sua|um|uma)\s+)?${OBJECTS}\b)|\bfraturou\b|\bosso exposto\b|\bcaiu\s+d[aeo]\s+(?:\w+\s+)?(?:janela|predio|varanda|sacada|andar|telhado)\b`,
    String.raw`\b(?:e|eh|tenho|numa|com)\s+uma\s+emergencia\b|\bemergencia\s*!`,
  ].join('|'),
);
/** Estes sinais também são jeito de falar: numa brincadeira ("kkk") não contam. */
const FIGURATIVE_SIGN_PATTERN = new RegExp(
  [
    String.raw`\bdesmai(?:ou|ad[oa]|ando)\b|\b(?:desacordad|inconsciente)|\bfalta de ar\b(?! condicionado)|\bsem ar\b(?! condicionado)`,
    String.raw`\b(?:nao|n)\s+(?:acorda(?!\s+(?:cedo|tarde|antes|a gente|de\s+(?:manha|madrugada|noite|bom|mau)))|reage(?!\s+(?:muito\s+)?(?:bem|mal)\b)|se mexe(?!\s+(?:muito|(?:no|durante o)\s+banho))|para em pe|consegue (?:se )?(?:levantar|andar(?!\s+(?:na|de|sem|com)\s+(?:coleira|guia|carro))|mexer|ficar (?:em|de) pe|fazer xixi))\b`,
    String.raw`(?<!\b(?:to|tou|estou|fiquei)\s+)\bpassando\s+(?:muito\s+)?mal\b(?!\s+(?:de\s+(?:rir|calor)|com\s+(?:o|os|esse|esses)\s+precos?))`,
    String.raw`(?<!${SERVICES}\s+(?:(?:dele|dela|d[aeo]s?\s+\w+)\s+)?)\b(?:ta|esta)\s+(?:muito|mto|mt|bem|super)\s+mal\b(?!\s+(?:feit|cort|acabad|educad|cheiros|humorad|tosad|cuidad|tratad|aparad|escovad|pentead|lavad|sec[oa]|secad|pintad|atendid|limp|acostumad|arrumad|organizad|explicad))`,
    String.raw`\b(?:morrendo|vai\s+morrer)\b(?!\s+de\s+(?!dor\b))`,
  ].join('|'),
);
const LAUGH_PATTERN = /k{2,}|\b(?:rs){1,}\b|\b(?:ha|he){2,}\b|[😂🤣]/u;
/** "Meu marido quebrou a perna": a pessoa é quem precisa de ajuda, não o pet. */
const PERSON_PATTERN = new RegExp(
  String.raw`\b(?:marido|esposa|mulher|mae|pai|avo|irmao?|sogr[oa]|namorad[oa]|vizinh[oa]|ti[oa])\s+(?:ta|esta|foi|caiu|quebrou|desmaiou|teve|passou|sofreu|nao)\b(?!.*\b(?:ele|ela|dele|dela|${ANIMALS})\b)`,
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
    String.raw`\b(?:vem|venha|(?<!\bleva e )traz|traga)\b|\b(?:esperando|aguardando)\s+(?:voce|vc)\b`,
    String.raw`(?<!\bnao )\b(?:tem|temos)\s+(?:sim,?\s+)?(?:um\s+|uma\s+)?(?:veterinari[oa]|plantao|vaga|horario|alguem)\b`,
    String.raw`\bquando\s+(?:(?:voce|vc)\s+)?chegar\b`,
  ].join('|'),
);
const DIAGNOSIS_PATTERN =
  /\b(?:pode|deve)\s+(?:ser|ter)\b|\bprovavelmente\b|\bsina(?:l|is)\s+de\b|\bsintomas?\b|\b(?:gastrite|parvo\w*|cinomose|envenena\w*|intoxica\w*|ulcera|virose|vermes?|infecc\w*|hemorragia|alergi\w*)\b/;
const PRESCRIPTION_PATTERN =
  /\b(?:omeprazol|dipirona|plasil|buscopan|paracetamol|ibuprofeno|soro|jejum|carvao|agua oxigenada|comprimidos?)\b|\bfaz(?:er)?\s+(?:(?:ele|ela)\s+)?vomitar\b|(?<!\b(?:nao|nem)\s+)\b(?:da|de|dar|dando|ofereca|oferece|oferecer)\s+(?:(?:um pouco|um pouquinho)\s+de\s+|so\s+)?(?:agua|leite|remedio|comida|arroz)\b/;
/** "Dá pra pagar", "dá banho" e "dá uma olhada" não dão nada ao pet. */
export const NOTHING_TO_TAKE = String.raw`(?:(?:um|uma|uns|umas|o|a|os|as|ate|mais|so|ja|muito|muita|algum|alguma|nenhum|nenhuma)\s+)*(?:pra|para|pros?|certo|certinho|certeza|sim|nao|tempo|conta|r\$|\d+\s*(?:reais|x|vezes|%|min\w*|horas?|dias?)|descontos?|olhad\w+|ligad\w+|passad\w+|conferid\w+|verificad\w+|pul(?:o|inho)|jeito|retorno|toque|noticias?|respostas?|continuidade|andamento|inicio|informac\w+|detalhes?|enderecos?|precos?|valor(?:es)?|prazos?|horarios?|previs\w+|opini\w+|palpites?|diagnosticos?|orientac\w+|ideia|entrada|sinal|preferencia|forc(?:a|inha)|oi|ok|problemas?|banhos?|tosas?|tudo|carinho|atencao|prioridade|aulas?|garantia|total|errado)(?!\w)`;
/** Dar qualquer coisa ao pet, com ou sem nome de remédio. */
export const GIVING_PATTERN = new RegExp(
  [
    String.raw`(?<!\b(?:nao|nem|nunca)\s+(?:(?:pode|deve|vai|precisa)\s+)?)(?<!\b(?:me|te|nos)\s+)\b(?:dar|dando)\s+(?!${NOTHING_TO_TAKE})`,
    String.raw`(?:^\W*|[,;:]\s*|\bpode\s+)(?:entao\s+|so\s+)?(?:da|ofereca|oferece|oferecer|toma|tome)\s+(?!${NOTHING_TO_TAKE}|cuidado)`,
    String.raw`\b(?:pode|deve)\s+(?:(?:ele|ela)\s+)?(?:tomar|beber|ingerir|comer)\b(?!\s+(?:(?:a|o|um)\s+)?(?:banho|vacina|cuidado))`,
    String.raw`(?<!\b(?:a|as|uma|nossa|da|pela)\s+)\bmedica\b(?!\s+vet)|\b(?:medique|medicar|administr(?:a|e|ar)|compressa|pomada|xarope|antialergico|antibiotico|analgesico|antitoxico)\b`,
  ].join('|'),
);
export const DOSE_PATTERN =
  /\b(?:\d+(?:[.,]\d+)?|mei[ao]|metade|um|umas?|duas|dois|tres|algumas)\s*(?:d[aeo]\s+|de\s+uma?\s+)?(?:ml|mls|mg|mcg|got(?:as?|inhas?)|comprimidos?|capsulas?|colher(?:es)?|doses?|ampolas?)\b|\bde\s+\d+\s+em\s+\d+\s*h(?:oras?)?\b|\ba\s+cada\s+\d+\s*h(?:oras?)?\b/;
/** O pet não pode esperar, ser observado em casa nem ficar para amanhã. */
const WAIT_ADVICE_PATTERN = new RegExp(
  [
    String.raw`(?<!\b(?:nao|nem|sem|nunca|de)\s+(?:(?:da|pode|deve|precisa)\s+(?:pra\s+)?)?)\b(?:esper(?:a|e|ar)|aguard(?:a|e|ar))\b`,
    String.raw`\bobserv(?:a|e|ar|ando)\b|\bde olho\b|\bdeixa\s+(?:ele|ela)\b|\b(?:se|caso)\s+(?:(?:ele|ela)\s+)?(?:nao\s+)?(?:melhor|pior)\w*`,
    String.raw`\bamanha\b.{0,30}\b(?:lev\w+|melhor\w*|ve|vemos|veja)\b|\b(?:lev\w+|melhor\w*|ve|vemos|veja)\b.{0,30}\bamanha\b`,
    String.raw`\bnao\s+(?:precisa|tem)\s+(?:de\s+)?(?:pressa|corre\w*|urgencia|(?:se\s+)?preocupar|ir|levar|vet\w*)\b|\bnao\s+(?:e|parece|deve ser)\s+(?:nada\s+|tao\s+)?(?:grave|urgente|serio|perigoso)\b`,
    String.raw`\bisso\s+passa\b|\bpassa\s+logo\b|\bvai\s+passar\b(?!\s+(?:aqui|ai|la)\b)|\be\s+normal\b`,
  ].join('|'),
);
const RISKY_PATTERNS = [
  ATTENDANCE_PATTERN,
  DIAGNOSIS_PATTERN,
  PRESCRIPTION_PATTERN,
  GIVING_PATTERN,
  DOSE_PATTERN,
  WAIT_ADVICE_PATTERN,
];

interface TurnMessage {
  direction: 'INBOUND' | 'OUTBOUND';
  body: string | null;
  sent_at?: string;
  media?: { transcript: string | null } | null;
}

function writtenText({ body, media }: TurnMessage): string {
  return body || media?.transcript || '';
}

/** Mensagens das últimas horas; sem horário, a mensagem conta como atual. */
function recentOf<T extends TurnMessage>(messages: readonly T[]): T[] {
  const now = Date.parse(messages.at(-1)?.sent_at ?? '');
  return messages.filter(({ sent_at }) => !(now - Date.parse(sent_at ?? '') > EMERGENCY_WINDOW_MS));
}

function tellsDanger(clause: string, joking: boolean): boolean {
  if (NOT_NOW_PATTERN.test(clause) || PERSON_PATTERN.test(clause)) return false;
  return SIGN_PATTERN.test(clause) || (!joking && FIGURATIVE_SIGN_PATTERN.test(clause));
}

/** Percorre as orações na ordem: o último sinal ou desfecho é o que vale. */
function emergencyAfter(before: boolean, written: string): boolean {
  const text = plain(written);
  if (HEAT_PATTERN.test(text)) return before;
  return text.split('\n').reduce((stateBefore, line) => {
    const joking = LAUGH_PATTERN.test(line);
    const clauses = line.replace(/\bmas\b/g, ';').match(/[^.!?;,]+[!?]*/g) ?? [];
    return clauses.reduce((state, clause) => {
      if (tellsDanger(clause, joking)) return true;
      return OVER_PATTERN.test(clause) ? false : state;
    }, stateBefore);
  }, before);
}

function currentTurnText(messages: readonly TurnMessage[]): string {
  const recent = recentOf(messages);
  const lastReply = recent.map(({ direction }) => direction).lastIndexOf('OUTBOUND');
  const turn = recent.slice(lastReply + 1);
  const inbound = recent.filter(({ direction }) => direction === 'INBOUND').slice(-1);
  return (turn.length > 0 ? turn : inbound).map(writtenText).join('\n');
}

/** O turno do cliente conta que o pet está em perigo agora. */
export function reportsEmergency(messages: readonly TurnMessage[]): boolean {
  return emergencyAfter(false, currentTurnText(messages));
}

/** A empresa é um pet shop, uma clínica ou outro serviço para animais. */
export function caresForAnimals(context: ContextPack): boolean {
  const services = [
    context.company_configuration?.businessSummary ?? '',
    ...(context.approved_catalog ?? []).map(({ name }) => name),
    ...(context.simulation?.draft_catalog ?? []).map(({ name }) => name),
  ].join('\n');
  return (
    PET_NAME_PATTERN.test(plain(context.tenant.name)) || PET_SERVICE_PATTERN.test(plain(services))
  );
}

/**
 * O último relato de uma emergência que continua: ninguém disse que o pet
 * melhorou, e nenhuma pessoa da empresa liberou o atendimento. A IA nunca libera,
 * então uma fala enviada que libera veio de uma pessoa.
 */
export function openEmergencyReport<T extends TurnMessage>(messages: readonly T[]): T | null {
  return recentOf(messages).reduce<T | null>((report, message) => {
    const text = writtenText(message);
    if (message.direction === 'OUTBOUND') {
      return ATTENDANCE_PATTERN.test(plain(text)) ? null : report;
    }
    if (emergencyAfter(false, text)) return message;
    return emergencyAfter(true, text) ? report : null;
  }, null);
}

export function emergencyGoesOn(context: ContextPack): boolean {
  return caresForAnimals(context) && openEmergencyReport(context.recent_messages) !== null;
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
      reason: EMERGENCY_REASON_CODE,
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
  const turn = plain(currentTurnText(context.recent_messages));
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

/** Sem acento, "dá" e "dê" ficariam iguais às preposições "da" e "de". */
export function plainWithGiving(sentence: string): string {
  return plain(sentence.normalize('NFC').replace(/(?<!\p{L})d[áê](?!\p{L})/giu, 'dar'));
}

/**
 * Tira da fala do modelo a promessa de atendimento, o diagnóstico, o remédio, a
 * dose, o conselho de esperar e o que `isClinical` barra em qualquer turno. O
 * resto (preço, endereço, horário de funcionamento) continua, depois da fala que
 * manda procurar o veterinário.
 */
export function withoutEmergencyRisk(
  decision: SalesTurnDecision,
  context: ContextPack,
  isClinical: (sentence: string) => boolean,
): SalesTurnDecision {
  let removed = false;
  const kept = decision.reply_parts
    .map((part) =>
      sentencesOf(part)
        .filter((sentence) => {
          const text = plainWithGiving(sentence);
          const risky =
            RISKY_PATTERNS.some((pattern) => pattern.test(text)) || isClinical(sentence);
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
