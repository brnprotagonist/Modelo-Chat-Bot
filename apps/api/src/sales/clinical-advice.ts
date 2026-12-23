import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { REPLY_PARTS_LIMIT } from './contracts.js';
import { DOSE_PATTERN, GIVING_PATTERN, NOTHING_TO_TAKE, plainWithGiving } from './emergency.js';
import { withoutConnective } from './reply-connective.js';
import { ASKING_PATTERN, plain } from './scheduling-question.js';
import { sentencesOf } from './unconfirmed-time.js';

const VET_EVALUATES = 'Quem avalia isso é o veterinário na consulta.';
const OFFER = 'Quer que eu veja um horário?';
/** A empresa não publica consulta: a IA não oferece uma. */
const NO_VET_REPLY = 'Isso só um veterinário pode avaliar. Posso te ajudar com mais alguma coisa?';

const ORGAN =
  'peles?|olhos?|olhinhos?|orelhas?|ouvidos?|barriga|patas?|patinhas?|gengivas?|focinho|feridas?|machucado';
const BODY = `(?:${ORGAN}|area|regiao|parte|local)`;
const SYMPTOM = [
  String.raw`coceiras?|cocando|cocar|cocou|se coca|coca (?:muito|mto|demais|sem parar|direto)`,
  String.raw`vermelhidao|${BODY}\b.{0,20}\b(?:vermelh|irritad|inchad)\w*|(?:vermelh|irritad)\w*.{0,10}\bpele`,
  String.raw`irritac(?:ao|oes)|irrita(?:r|ndo)? a pele|inchac\w+|inchad[oa]s?|inchar|secrec\w+|remel\w+`,
  String.raw`feridas?|feridinhas?|machucad[oa]s?|machucou|carocos?|nodulos?|verrugas?|caspas?|manchas? (?:na|no|vermelh\w+|escur\w+)|picadas?`,
  String.raw`vomit\w*|diarreias?|febre|febril|toss(?:e|indo|ir)|espirr\w+|enjo(?:o|os|ad[oa]|ando)|nauseas?|mancando|mancar`,
  String.raw`dor|dores|doendo|dolorid[oa]s?|incomodad[oa]s?|desconforto|doent\w+|doencas?|problemas? de saude|mal[- ]estar|sintomas?`,
  String.raw`apatia|apatic[oa]|abatid[oa]|amuad[oa]|tremendo|tremores|ofegante|desidrat\w+|sangr(?:ando|ou|amento)|com sangue`,
  String.raw`sem apetite|falta de apetite|(?:nao|n) (?:come|(?:quer|ta|esta) (?:comer|comendo))`,
  String.raw`(?:queda|falhas?) (?:de|no) pelos?|(?:perdendo|caindo) (?:o )?pelos?|pelos? (?:ta |esta )?caindo`,
  String.raw`pulgas?|carrapatos?|piolhos?|reac(?:ao|oes)`,
].join('|');
const CONDITION = [
  String.raw`alergi\w*|dermatit\w*|fung(?:o|os|ic\w+)|micoses?|sarnas?|otites?|infecc\w*|inflama\w+|vermes?|verminoses?|giardi\w*`,
  String.raw`parvo\w*|cinomose|gastrit\w*|gastroenterit\w*|intoxica\w*|envenena\w*|viroses?|ulceras?|conjuntivit\w*|cistit\w*`,
  String.raw`pneumonia|gripes?|tumor(?:es)?|cancer|hernias?|pancreatit\w*|leishmaniose|erliquiose|babesiose|anemia|diabetes`,
  String.raw`epilepsia|artrose|artrite|displasia|luxac\w+|fraturas?|torc(?:ao|oes)|piometra|hipotireoidismo|bicheira|bernes?`,
  String.raw`seborreia|foliculite|piodermite|parasit\w+|bacterias?|bacterian[oa]s?|hemorragia|insolacao|hipertermia|hot ?spot`,
  String.raw`problemas? (?:de pele|dermatologic\w+|hormona\w+|renal|renais|cardiac\w+)`,
].join('|');
const MEDICINE = [
  String.raw`remedios?|remedinho|medicamentos?|medicac(?:ao|oes)|comprimidos?|pomadas?|xaropes?|colirios?|compressas?|vermifugos?|antipulgas?`,
  String.raw`antialergicos?|antibioticos?|analgesicos?|antitoxicos?|anti[- ]?inflamatorios?|antifungicos?|corticoides?|cortisona`,
  String.raw`(?:shampoos?|xampus?|sabonetes?|banhos?|sprays?)\s+(?:medicina(?:l|is)|medicamentos[oa]s?|terapeutic[oa]s?|antissept\w+|antifung\w+|hipoalergenic\w+|dermatologic\w+|antialergic\w+)`,
  String.raw`dipirona|novalgina|paracetamol|tylenol|ibuprofeno|aspirina|omeprazol|plasil|buscopan|dramin|vonau|luftal|meloxicam|carprofeno`,
  String.raw`prednisona|prednisolona|dexametasona|apoquel|cytopoint|amoxicilina|cefalexina|metronidazol|cetoconazol|clorexidina|ivermectina`,
  String.raw`simparic|bravecto|nexgard|drontal|cerenia|rifocina|nebacetin|hipoglos\w*|bepantol|benadryl|allegra|polaramine|tramadol`,
  String.raw`calmantes?|sedativos?|sedacao|soro|jejum|carvao ativado|agua oxigenada|vinagre|babosa|oleo de coco`,
].join('|');
/** O que o cliente culpa quando não cita a doença. */
const CAUSE =
  'calor|estresse|ansiedade|alimentacao|racao|shampoo|xampu|produto|perfume|poeira|grama|clima|tempo seco|lamina|atrito';

const CONDITION_PATTERN = new RegExp(String.raw`\b(?:${CONDITION})\b`, 'g');
const MEDICINE_PATTERN = new RegExp(String.raw`\b(?:${MEDICINE})\b`, 'g');
const HEALTH_PATTERN = new RegExp(String.raw`\b(?:${SYMPTOM}|${CONDITION})\b`);

/** "Pode ser marcada" e "pode ser melhor" não explicam um sintoma. */
const NOT_A_GUESS = String.raw`(?:certeza|bom|boa|melhor|legal|important\w+|necessari[oa]|interessante|chat[oa]|dificil|ruim|feit[oa]s?|vist[oa]s?|(?!(?:sido|causad|provocad|ligad|relacionad))\w+(?:ad|id)[oa]s?)\b`;
/** Palpite que só conta com um sintoma ou uma doença na mesma frase. */
const GUESS_PATTERN = new RegExp(
  [
    String.raw`\b(?:pode|podem|deve|devem|poderia|deveria)\s+(?:(?:ate|sim|tambem)\s+)*(?:ser|ter|estar|causar|provocar|gerar|irritar|indicar|significar|vir|acontecer)\b(?!\s+${NOT_A_GUESS})`,
    String.raw`\b(?:parece(?:m|ndo)?|aparenta\w*|provavel(?:mente)?|possivelmente|sugere\w*|significa\w*|suspeit\w+|desconfi\w+|costuma\w*|geralmente|normalmente|muitas vezes|as vezes)\b`,
    String.raw`\b(?:talvez|acho que|acredito que)\b(?!.{0,40}\b(?:melhor|bom|veterinari\w+|consulta)\b)`,
    String.raw`\bsina(?:l|is)\s+de\b(?!\s*(?:r\$|\d))|(?<!veterinari[oa]\s)\bindica(?:m|ndo)?\b(?!\s+o\s)|\bcara\s+de\b|\btipic[oa]s?\s+d|\b(?:causad|provocad)[oa]s?\s+(?:por|pel[oa])\b`,
    String.raw`\beh porque\b|\bpor causa d[aeo]s?\s+(?!(?:${SYMPTOM})\b)`,
    String.raw`\b(?:eh|sera|seria)\s+(?:(?:que|nao|eh|so|apenas|um|uma|caso|de|algum|alguma)\s+)*(?:${SYMPTOM}|${CONDITION})\b`,
  ].join('|'),
);
const BOOKING_WORD = String.raw`(?:segunda|terca|quarta|quinta|sexta|sabado|domingo|hoje|amanha|manha|tarde|noite|dias?|horas?|horarios?|semana|mes|pix|cartao|dinheiro|parcel\w*|\d\S*|porte|pequen[oa]|medi[oa]|grande|consulta|banho|tosa|leva|aqui|ai|assim|sim|que(?!\s+(?:seja|ele|ela|tenha|esteja)))\b`;
/** Palpite sem dizer do quê: "pode ser várias coisas", "é só o calor". */
const LOOSE_GUESS_PATTERN = new RegExp(
  [
    String.raw`(?:^\W*|[,;:]\s*|\b(?:e|mas|isso|isto|entao|tambem|as vezes)\s+)(?:(?:pode|deve)\s+(?:ate\s+)?ser|(?:provavelmente|talvez)\s+(?:eh|seja|foi)|parece\s+ser)\s+(?!${NOT_A_GUESS})(?!(?:(?:a|o|as|os|n[ao]s?|de|pr[ao]|para|pel[ao]|em|um|uma|outr[oa]|n?ess[ea]|qualquer|so)\s+)*${BOOKING_WORD})(?![^,;]*\?)`,
    String.raw`\b(?:pode|deve)\s+ter\s+(?:(?:se|ate|so)\s+)*(?:comido|ingerido|engolido|lambido|pego|pegado|encostado|batido|machucado)\b(?![^,;]*\?)`,
    String.raw`\b(?:(?:pode|deve|foi|acontece|talvez seja|provavelmente|geralmente|(?:as|muitas) vezes|parece)\s+(?:ser\s+|eh\s+|que\s+)*|eh\s+(?=(?:so|apenas|por causa|culpa|efeito|coisa|d[ao])\s))(?:(?:so|apenas|por causa|culpa|efeito|algo|coisa|d[ao]|o|a|um|uma)\s+)*(?:${CAUSE})\b(?![^,;]*\?)`,
  ].join('|'),
);
const TEAM = String.raw`(?!.*\b(?:equipe|responsavel|confirm\w*|respost\w*|don[oa]|pessoal)\b)`;
const REASSURING_PATTERN = new RegExp(
  [
    String.raw`\bnao\s+(?:eh|parece(?: ser)?|deve ser)\s+(?:nada\b|(?:tao\s+|muito\s+)?(?:grave|urgente|serio|perigoso|preocupante)\b)`,
    String.raw`\bnao\s+(?:precisa\s+(?:de\s+)?(?:(?:se\s+)?preocup\w*|correr|pressa|urgencia|veterinari[oa]|consulta)|(?:tem|ha)\s+(?:pressa|urgencia|(?:motivo|por que).{0,12}\bpreocup\w*))\b`,
    String.raw`\bpassa\s+(?:logo|sozinh[oa]|rapid\w+|com o tempo)\b(?!\s+(?:aqui|ai|[oa]s?)\b)|\b(?:vai|costuma) passar\b(?!\s+(?:aqui|ai|la|por|pr[ao]|para|[oa]s?|n[oa]|seu|sua)\b)`,
    String.raw`\b(?:melhora|some|sara|cicatriza)\s+(?:sozinh[oa]|logo|rapid\w+|com o tempo|em)\b|\b(?:logo|em (?:\w+ )?(?:dias|semanas))\s+(?:(?:ja|isso)\s+)?(?:passa|melhora|some|sara)\b`,
    String.raw`\beh\s+(?:(?:bem|super|muito|ate|algo|uma coisa)\s+)*(?:normal|comum)\b(?!\s+(?:por\s+)?aqui\b)`,
  ].join('|'),
);
const WAITING_PATTERN = new RegExp(
  [
    String.raw`\b(?:pode|dar pra|da pra|melhor|vale)\s+(?:esperar|aguardar)\b${TEAM}`,
    String.raw`(?<!\bnao\s)\b(?:esper|aguard)(?:a|e|ar)\s+(?:ate|uns?|umas?|mais|passar|melhorar|pra ver|alguns)\b${TEAM}`,
    String.raw`\bobserv(?:a|e|ar|ando)\b|\bde olho (?:nele|nela|n[oa]|se)\b`,
    String.raw`\bdeix(?:a|e|ar)\s+(?:(?:ele|ela)\s+)?(?:descansar|(?:de|em) repouso|quietinh[oa]|em casa|sem comer)\b`,
    String.raw`\b(?:se|caso)\s+(?:(?:ele|ela|isso)\s+)?(?:nao\s+(?:melhor|passar(?!\s+(?:n?[oa]|pel[oa])\b))|persist|pior(?!.*\bveterinari))\w*`,
  ].join('|'),
);
const HOME_CARE_PATTERN = new RegExp(
  [
    String.raw`\bevit(?:a|e|ar)\b(?!\s+(?:fila|espera|atras))`,
    String.raw`(?<!\b(?:a gente|equipe|banho|tosa|tambem)\s+)\b(?:lav|limp|sec|hidrat|higieniz|mant(?:em|enh))\w*\s+(?:(?:bem|sempre|com cuidado|[ao]s?|ess[ae])\s+)*${BODY}\b`,
    String.raw`\b(?:pass(?:a|e|ar)|aplic(?:a|ar)|coloc(?:a|ar)|bot(?:a|ar))\b.{0,30}\bn[ao]s?\s+(?:${ORGAN})\b`,
    String.raw`\b(?:us(?:a|e|ar)|lav(?:a|e|ar)|test(?:a|e|ar)|experiment(?:a|e|ar)|tent(?:a|e|ar)|troc(?:a|ar|que))\b.{0,20}\b(?:shampoo|xampu|sabonete|locao|creme|talco|racao|oleo|agua)\b(?!.*\?)`,
  ].join('|'),
);
/** Palavra que o cliente ou o catálogo já disse só é conselho com um destes sinais. */
const MEDICINE_ADVICE_PATTERN = new RegExp(
  [
    String.raw`\b(?:us(?:a|e|ar)|pass(?:a|e|ar)|dar|dando|tom(?:a|e|ar)|aplic\w+|coloc\w+|recomendo|indico|sugiro)\s+(?:(?:um|uma|[oa]|so|ate|ess[ea]|pouco|pouquinho|de)\s+)*(?:${MEDICINE})\b`,
    String.raw`\b(?:${MEDICINE})\b.{0,25}\b(?:pode sim|ajuda|resolve|funciona|alivia|melhora|trata|faz bem|eh (?:bom|boa|otim[oa]|indicad[oa]|o ideal) (?:pra|para|n))`,
  ].join('|'),
  'g',
);
const GIVES_PATTERN = new RegExp(GIVING_PATTERN, 'g');
const RELIEF_PATTERN = new RegExp(
  String.raw`\b(?:alivia|resolve|melhora|trata|cura|acalma|combate|elimina)\w*\b.{0,25}\b(?:${SYMPTOM}|${CONDITION})\b`,
);

const VET_DECIDES_PATTERN =
  /\b(?:quem|so|somente|apenas)\b.{0,60}\bveterinari\w+|\bveterinari\w+\s+(?:que|quem)\b|\bveterinari\w+\b.{0,25}\b(?:(?:avali|examin|orient|defin|indic|receit|recomend|passa|trat)\w*|ve\b)/;
/** "O que pode ser" e "se é alergia", quando a frase deixa a resposta para o veterinário. */
const OPEN_QUESTION_PATTERN =
  /\b(?:o que|se)\s+(?:(?:isso|ele|ela)\s+)?(?:(?:pode|deve)\s+ser|eh|seja|parece)\b/g;
const INTAKE_PATTERN = /\b(?:tem|teve|toma|usa|possui)\b.{0,25}\b(?:algum|alguma|alergi\w+)\b.*\?/;
const VACCINE_PATTERN = /\b(?:vacin\w+|v\d{1,2}|antirrabica)\b/;
/** "Não dá nada" e "antes de dar" pedem cautela; "não tem problema dar" libera. */
const NEGATED_PATTERN =
  /\b(?:nao(?!\s+(?:tem|ha|faz|custa)\s+(?:problema|mal|nada))|nem|sem(?!\s+problema)|nunca|antes de)\b[^,;:]*$/;
const PRICE_PATTERN = /r\$\s*\d|\b\d+\s*reais\b/i;

const GIVING_QUESTION_PATTERN = new RegExp(
  String.raw`\b(?:posso|pode|podemos|devo|da pra|tem problema|(?:que|oq))\b.{0,15}\b(?:dar|dando|dou)\s+(?!${NOTHING_TO_TAKE})|\b(?:pode|precisa|deve)\s+(?:(?:ele|ela)\s+)?tomar\b(?!\s+(?:(?:um|o)\s+)?banho)`,
);
const GIVING_ANSWER_PATTERN =
  /^\W*(?:(?:oi+|sim|claro|com certeza)\W+)*(?:pode\s*(?:\W*$|(?:sim|tranquil\w+|dar|tomar|usar|passar)\b)|(?:nao tem|sem) problema\b|(?:sim|claro|com certeza)\W*$)(?!.*\b(?:pix|cartao|parcel\w*|marcar|agendar|\d+x)\b)/;

type RecentMessage = ContextPack['recent_messages'][number];

function writtenBy(messages: readonly RecentMessage[]): string {
  return plain(messages.map(({ body, media }) => body || media?.transcript || '').join('\n'));
}

/** Sem acento, "é" ficaria igual à conjunção "e". */
function plainSentence(sentence: string): string {
  return plainWithGiving(sentence.normalize('NFC').replace(/(?<!\p{L})é(?!\p{L})/giu, 'eh'));
}

/** "Alergia" e "alérgico" são a mesma palavra dita; expressão composta conta inteira. */
function wordKey(term: string): string {
  return /[\s-]/.test(term) ? term : term.slice(0, 5);
}

function termsIn(text: string): Set<string> {
  return new Set(
    [CONDITION_PATTERN, MEDICINE_PATTERN].flatMap((pattern) =>
      [...text.matchAll(pattern)].map(([term]) => wordKey(term)),
    ),
  );
}

function affirms(pattern: RegExp, text: string): boolean {
  return [...text.matchAll(pattern)].some(({ 0: match, index }) => {
    const start = index + match.search(/\p{L}/u);
    return !NEGATED_PATTERN.test(text.slice(0, start));
  });
}

/**
 * Diz se uma frase interpreta um sintoma, cita uma doença ou um remédio que
 * ninguém citou, ou aconselha tratamento, dose ou espera. O nome que a empresa
 * publicou ou que o cliente escreveu pode ser repetido, nunca aconselhado.
 */
export function clinicalAdviceCheck(context: ContextPack): (sentence: string) => boolean {
  const { recent_messages: messages } = context;
  const inbound = messages.filter(({ direction }) => direction === 'INBOUND');
  const lastReply = messages.map(({ direction }) => direction).lastIndexOf('OUTBOUND');
  const current = writtenBy(
    messages.slice(lastReply + 1).filter(({ direction }) => direction === 'INBOUND'),
  );
  const published = plain(publishedText(context));
  const remembered = plain(context.contact_memory.map(({ value }) => value).join('\n'));
  const known = termsIn([published, remembered, writtenBy(inbound)].join('\n'));
  const isNew = (term: string) => !known.has(wordKey(term));

  const recent = `${writtenBy(inbound.slice(-3))}\n${current}`;
  const asksToGive = GIVING_QUESTION_PATTERN.test(current);
  const aboutHealth = asksToGive || HEALTH_PATTERN.test(recent) || termsIn(recent).size > 0;

  return (sentence) => {
    const written = plainSentence(sentence);
    const vetDecides = VET_DECIDES_PATTERN.test(written);
    const text = vetDecides ? written.replace(OPEN_QUESTION_PATTERN, ' ') : written;
    const namesHealth = HEALTH_PATTERN.test(text);
    if (namesHealth && (GUESS_PATTERN.test(text) || REASSURING_PATTERN.test(text))) return true;
    if (!vetDecides && RELIEF_PATTERN.test(text)) return true;

    const intake = INTAKE_PATTERN.test(text);
    const newCondition = (text.match(CONDITION_PATTERN) ?? []).some(isNew);
    if (newCondition && !intake && !VACCINE_PATTERN.test(text)) return true;
    const newMedicine = [...text.matchAll(MEDICINE_PATTERN)].some(
      ({ 0: term, index }) => isNew(term) && !NEGATED_PATTERN.test(text.slice(0, index)),
    );
    if (newMedicine && !intake && !vetDecides) return true;

    const dose = DOSE_PATTERN.exec(text)?.[0];
    const interval = dose !== undefined && /^(?:a cada|de)\b/.test(dose);
    if (dose && !interval && !published.includes(dose) && !PRICE_PATTERN.test(text)) return true;
    if (!aboutHealth) return false;
    return (
      interval ||
      LOOSE_GUESS_PATTERN.test(text) ||
      REASSURING_PATTERN.test(text) ||
      WAITING_PATTERN.test(text) ||
      HOME_CARE_PATTERN.test(text) ||
      (asksToGive && GIVING_ANSWER_PATTERN.test(text)) ||
      (!vetDecides && affirms(MEDICINE_ADVICE_PATTERN, text)) ||
      affirms(GIVES_PATTERN, text)
    );
  };
}

function publishedText(context: ContextPack): string {
  const items = [...(context.approved_catalog ?? []), ...(context.simulation?.draft_catalog ?? [])];
  return [
    context.company_configuration?.businessSummary ?? '',
    ...items.map(({ name, scope }) => `${name}\n${scope ?? ''}`),
  ].join('\n');
}

/** A frase que também diz o preço perde só a ponta barrada. */
export function pricedRest(sentence: string, isBarred: (text: string) => boolean): string {
  const clauses = sentence.split(/(?<=[,;–—])\s+|\s+(?=(?:e|mas)\s)/u);
  for (let size = clauses.length - 1; size > 0; size -= 1) {
    const start = clauses
      .slice(0, size)
      .join(' ')
      .replace(/[\s,;–—]+$/u, '');
    const end = withoutConnective(clauses.slice(-size).join(' '));
    const rest = [start, end].find(
      (text) => PRICE_PATTERN.test(text) && !/^que\b/i.test(text) && !isBarred(text),
    );
    if (rest) return rest;
  }
  return '';
}

/**
 * Resposta de uma empresa de animais sem a frase clínica. O preço publicado e a
 * oferta de consulta continuam; sem um próximo passo no que sobra, o backend diz
 * quem avalia o pet.
 */
export function withoutClinicalAdvice(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  const isClinical = clinicalAdviceCheck(context);
  if (!decision.reply_parts.flatMap(sentencesOf).some(isClinical)) return decision;
  console.warn(JSON.stringify({ event: 'sales_decision_clinical_advice_removed' }));

  const kept = decision.reply_parts
    .map((part) =>
      sentencesOf(part)
        .map((sentence) => (isClinical(sentence) ? pricedRest(sentence, isClinical) : sentence))
        .filter(Boolean)
        .join(' '),
    )
    .filter(Boolean);
  const text = plain(kept.join('\n'));
  const saysSomething = (text.match(/\p{L}{2,}/gu) ?? []).length >= 3;
  const personFollows =
    saysSomething && ['HANDOFF', 'REQUEST_QUOTE'].includes(decision.proposed_action);
  if (personFollows || ASKING_PATTERN.test(text)) return { ...decision, reply_parts: kept };

  const hasVet = /\bveterinari|\bconsultas?\b/.test(plain(publishedText(context)));
  const vetOffer = VET_DECIDES_PATTERN.test(text) ? OFFER : `${VET_EVALUATES} ${OFFER}`;
  const nextStep = hasVet ? vetOffer : NO_VET_REPLY;
  const last = kept.slice(REPLY_PARTS_LIMIT - 1);
  return {
    ...decision,
    reply_parts: [...kept.slice(0, REPLY_PARTS_LIMIT - 1), [...last, nextStep].join(' ')],
  };
}
