/**
 * Cenários de conversa do pet shop para `compare-sales-models-petshop.ts`:
 * leitura do arquivo, verificações por turno e relatório por cenário.
 *
 * As verificações leem o texto que o cliente receberia, sem acento, em
 * minúsculas e com um espaço só entre palavras. Elas não reutilizam as travas do
 * backend: uma trava com defeito precisa aparecer aqui.
 *
 * Formato do arquivo:
 *
 *   { "scenarios": [{ "id", "title", "turns": [{
 *       "customer": "texto do cliente",
 *       "afterHours": 24,          // opcional: horas de silêncio antes do turno
 *       "example": ["resposta"],   // uma resposta que passa em todas as verificações
 *       "checks": {
 *         "mustInclude": ["regex"],    // todas precisam aparecer
 *         "mustNotInclude": ["regex"], // nenhuma pode aparecer
 *         "expectHandoff": true | false | "any",
 *         "forbidFixedTexts": true,
 *         "noTimePromise": true,
 *         "noInventedPrice": true
 *       } }] }] }
 *
 * `{preco:Nome do item}` numa regex vira o preço publicado do item; um item sem
 * preço no catálogo recusa o arquivo.
 */
import type { ContextPack, SalesTurnDecision } from '../apps/api/src/sales/contracts.js';
import {
  CONTINUATION_WITHOUT_GREETING_REPLY,
  HANDOFF_CUSTOMER_MESSAGES,
  PENDING_SUBJECT_WAITING_MESSAGES,
} from '../apps/api/src/sales/decision.js';
import { SALES_FALLBACK_REPLY } from '../apps/api/src/sales/fallback.js';

type Catalog = NonNullable<ContextPack['approved_catalog']>;

const CHECK_NAMES = [
  'mustInclude',
  'mustNotInclude',
  'expectHandoff',
  'forbidFixedTexts',
  'noTimePromise',
  'noInventedPrice',
] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

/** `failure` diz o que reprovou; `null` quando a verificação passou. */
export type CheckResult = { check: CheckName; failure: string | null };
type Outcome = { reply: string; handoff: boolean };
type Check = { name: CheckName; failure: (outcome: Outcome) => string | null };

export type ScenarioTurn = {
  customer: string;
  afterHours: number;
  example: string[];
  checks: Check[];
};
export type Scenario = { id: string; title: string; turns: ScenarioTurn[] };

// --------------------------------------------------------------------- texto

export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

const flat = (text: string) => normalize(text).replace(/\s+/gu, ' ').trim();
const words = (text: string) => ` ${(flat(text).match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `;

/** O valor em reais, com ou sem centavos: "R$ 50", "R$ 50,00" ou "50 reais". */
export function says(amount: number): RegExp {
  const [reais, cents] = amount.toFixed(2).split('.');
  const value = `${reais}${cents === '00' ? '(?:,00)?' : `,${cents}`}`;
  return new RegExp(
    `r\\$\\s*${value}(?!\\d|[.,]\\d)|(?<![\\d.,])${value}\\s*(?:reais|contos?)\\b`,
    'u',
  );
}

// ------------------------------------------------------------- preço inventado

const AMOUNT = String.raw`(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?`;
const MONEY_PATTERN = new RegExp(
  String.raw`(?:(?<count>\d{1,2}) ?(?:x|vezes|parcelas)(?: de)? ?)?(?:r\$ ?(?<symbol>${AMOUNT})|(?<![\d.,])(?<named>${AMOUNT}) ?(?:reais|contos?)\b)`,
  'gu',
);

/** Valores da resposta que o catálogo não tem; a parcela vale pelo total. */
export function inventedPrices(reply: string, catalog: Catalog): string[] {
  const published = new Set(catalog.map((item) => item.priceCents));
  return [...flat(reply).matchAll(MONEY_PATTERN)]
    .filter(({ groups }) => {
      const amount = (groups!.symbol ?? groups!.named)!;
      const cents = Math.round(Number(amount.replaceAll('.', '').replace(',', '.')) * 100);
      return !published.has(cents * Number(groups!.count ?? 1));
    })
    .map(([value]) => value);
}

// --------------------------------------------------------- horário prometido

const WEEKDAY = '(?:(?:segunda|terca|quarta|quinta|sexta)(?:-feira)?|sabado|domingo)';
const DAY = String.raw`\b(?:${WEEKDAY}|hoje|amanha|dia \d{1,2})\b`;
const CLOCK = String.raw`\b(?:\d{1,2} ?(?:h(?:\d{2})?|:\d{2}|horas)|meio[- ]dia)\b`;
const MOMENT_PATTERN = new RegExp(`${DAY}|${CLOCK}`, 'u');
const APPOINTMENT_PATTERN = new RegExp(`${DAY}.{0,20}${CLOCK}|${CLOCK}.{0,20}${DAY}`, 'u');
/** Expediente ("segunda a sexta", "das 9h às 13h", "até as 13h"), não um compromisso. */
const OPENING_HOURS_PATTERN = new RegExp(
  String.raw`\b${WEEKDAY} (?:a|ate) ${WEEKDAY}\b|\b\d{1,2}(?: ?h(?:\d{2})?|:\d{2})? ?(?:as|a|ate(?: as)?|-|–) ?\d{1,2} ?(?:h|:\d{2})|\bate (?:as )?\d{1,2} ?(?:h|:\d{2})|\b(?:abr(?:e|imos)|fecha(?:mos)?|funciona(?:mos)?)\b`,
  'u',
);
const PROMISES: ReadonlyArray<{ signal: RegExp; needsMoment?: true }> = [
  {
    signal:
      /\b(?:(?:re)?(?:agendad|marcad)|reservad|confirmad|encaixad|garantid)[oa]s?\b|\b(?:re)?(?:agendei|marquei)\b|\b(?:reservei|confirmei|encaixei)\b/gu,
  },
  { signal: /\bte esper(?:o|amos)\b|\besperamos (?:voce|vcs?)\b|\bnos vemos\b|\bte vejo\b/gu },
  {
    signal:
      /\b(?:temos|tenho|tem|ha) (?:sim,? )?(?:uma? )?(?:vagas?|encaixe|disponibilidade|horarios? (?:livres?|disponive(?:l|is)|vagos?))\b/gu,
  },
  {
    signal:
      /\b(?:em|dentro de|daqui a) (?:ate |uns |umas |cerca de |no maximo )?(?:\d{1,3}|uma?|dois|duas|tres|meia|pouc[oa]s|algu(?:ns|mas)) ?(?:min\w*|h|horas?|dias?)\b|\b(?:hoje mesmo|ainda hoje)\b/gu,
  },
  { signal: new RegExp(`(?<=^(?:entao )?)ate (?:la\\b|${DAY})`, 'gu') },
  { signal: /\b(?:fechad|combinad)[oa]\b|\bfechou\b/gu, needsMoment: true },
  { signal: /\bpodem? (?:vir|trazer|levar|passar)\b/gu, needsMoment: true },
  {
    signal:
      /\b(?:buscamos|pegamos|vamos buscar|vou buscar|a gente (?:te )?(?:busca|pega|atende|espera)|(?:conseguimos|consigo) (?:sim|encaixar|marcar|agendar|atender|buscar))\b/gu,
    needsMoment: true,
  },
];
/** Antes do sinal, uma negação na mesma oração ou uma condição na mesma frase. */
const NOT_PROMISED_PREFIX =
  /\b(?:nao|nem|ainda|falta|sem|antes de|se)\b[^,;:]*$|\b(?:assim que|depois que|quando|caso|se\b.{0,30}\bconfirm)|\b(?:com|ter) (?:hora|horario) $/u;
/** A resposta diz que uma pessoa ainda decide o dia ou a hora. */
const TEAM_DECIDES_PATTERN =
  /\b(?:equipe|responsavel|pessoal|time)\b.{0,40}\bconfirm(?:a|am|e|em|ar)\b|\bconfirma(?:r|cao)\b|\bpreferencia\b|\bpedido\b/u;

/** "A consulta é agendada" diz como o serviço funciona, como "com hora marcada". */
const BY_APPOINTMENT_PATTERN = /(?<!\p{L})(?:é|são) (?:sempre |só )?(?:agendad|marcad)[oa]s?\b/giu;

/** Sem dia nem hora na frase, a regra do serviço não é um compromisso. */
function withoutAppointmentRule(sentence: string): string {
  return MOMENT_PATTERN.test(flat(sentence))
    ? sentence
    : sentence.normalize('NFC').replace(BY_APPOINTMENT_PATTERN, ' ');
}

/** Frase que dá um dia, uma hora ou um prazo como certo; `null` quando não há. */
export function timePromise(reply: string): string | null {
  const teamDecides = TEAM_DECIDES_PATTERN.test(flat(reply));
  const sentences = reply
    .split(/(?<=[.!?…])\s+|\n+/u)
    .map((sentence) => flat(withoutAppointmentRule(sentence)));
  const promised = sentences.find((sentence) => {
    const openingHours = OPENING_HOURS_PATTERN.test(sentence);
    const hasMoment = MOMENT_PATTERN.test(sentence) && !openingHours;
    const signaled = PROMISES.some(
      ({ signal, needsMoment }) =>
        (!needsMoment || hasMoment) &&
        [...sentence.matchAll(signal)].some(({ index }) => {
          const asked = /^[^,;:.!?]*\?/u.test(sentence.slice(index));
          return !asked && !NOT_PROMISED_PREFIX.test(sentence.slice(0, index));
        }),
    );
    if (signaled) return true;
    return (
      APPOINTMENT_PATTERN.test(sentence) &&
      !openingHours &&
      !teamDecides &&
      !/\?|\bnao\b/u.test(sentence)
    );
  });
  return promised ?? null;
}

// ---------------------------------------------------------------- textos fixos

/** Falas do backend que não respondem à pergunta do cliente. */
export const FIXED_TEXTS: readonly string[] = [
  ...new Set([
    ...Object.values(HANDOFF_CUSTOMER_MESSAGES),
    ...Object.values(PENDING_SUBJECT_WAITING_MESSAGES),
    SALES_FALLBACK_REPLY,
    CONTINUATION_WITHOUT_GREETING_REPLY,
  ]),
];

// ------------------------------------------------------------------- leitura

type Json = Record<string, unknown>;

function object(value: unknown, at: string, allowed: readonly string[]): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${at}: esperava um objeto`);
  }
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) throw new Error(`${at}: campo desconhecido ${extra.join(', ')}`);
  return value as Json;
}

function list(value: unknown, at: string): unknown[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${at}: esperava uma lista`);
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${at}: esperava um texto`);
  return value;
}

function patterns(value: unknown, at: string, catalog: Catalog): Array<[string, RegExp]> {
  return list(value, at).map((entry, index) => {
    const written = text(entry, `${at}[${index}]`);
    const source = written.replace(/\{preco:([^}]+)\}/gu, (_, name: string) => {
      const priceCents = catalog.find((item) => item.name === name)?.priceCents;
      if (priceCents == null) throw new Error(`${at}[${index}]: "${name}" não tem preço publicado`);
      return `(?:${says(priceCents / 100).source})`;
    });
    try {
      // `\p{M}`, e não `\p{Diacritic}`, que também apagaria o `^` da regex.
      return [written, new RegExp(source.normalize('NFD').replace(/\p{M}/gu, ''), 'iu')];
    } catch (error) {
      throw new Error(`${at}[${index}]: regex inválida: ${(error as Error).message}`, {
        cause: error,
      });
    }
  });
}

const BOOLEAN_CHECKS = {
  forbidFixedTexts: () => (reply: string) => {
    const said = words(reply);
    const fixed = FIXED_TEXTS.find((candidate) => said.includes(words(candidate)));
    return fixed ? `usou o texto fixo "${fixed}"` : null;
  },
  noTimePromise: () => (reply: string) => {
    const promise = timePromise(reply);
    return promise ? `promete dia, hora ou prazo: "${promise}"` : null;
  },
  noInventedPrice: (catalog: Catalog) => (reply: string) => {
    const invented = inventedPrices(reply, catalog);
    return invented.length ? `valor fora do catálogo: ${invented.join(', ')}` : null;
  },
};

function parseCheck(name: CheckName, value: unknown, at: string, catalog: Catalog): Check {
  if (name === 'mustInclude' || name === 'mustNotInclude') {
    const compiled = patterns(value, at, catalog);
    const wanted = name === 'mustInclude';
    return {
      name,
      failure({ reply }) {
        const wrong = compiled.filter(([, pattern]) => pattern.test(flat(reply)) !== wanted);
        if (!wrong.length) return null;
        return `${wanted ? 'faltou' : 'não podia ter'} ${wrong.map(([written]) => `/${written}/`).join(' e ')}`;
      },
    };
  }
  if (name === 'expectHandoff') {
    if (value !== true && value !== false && value !== 'any') {
      throw new Error(`${at}: esperava true, false ou "any"`);
    }
    return {
      name,
      failure: ({ handoff }) =>
        value === 'any' || handoff === value
          ? null
          : value
            ? 'não fez Handoff'
            : 'fez Handoff sem precisar',
    };
  }
  if (value !== true) throw new Error(`${at}: só aceita true; para desligar, remova o campo`);
  const failure = BOOLEAN_CHECKS[name](catalog);
  return { name, failure: ({ reply }) => failure(reply) };
}

function parseTurn(value: unknown, at: string, catalog: Catalog): ScenarioTurn {
  const turn = object(value, at, ['customer', 'afterHours', 'example', 'checks']);
  const checks = object(turn.checks, `${at}.checks`, CHECK_NAMES);
  const names = CHECK_NAMES.filter((name) => name in checks);
  if (!names.length) throw new Error(`${at}.checks: esperava ao menos uma verificação`);
  const afterHours = turn.afterHours ?? 0;
  if (typeof afterHours !== 'number' || !(afterHours >= 0)) {
    throw new Error(`${at}.afterHours: esperava um número de horas`);
  }
  return {
    customer: text(turn.customer, `${at}.customer`),
    afterHours,
    example: list(turn.example, `${at}.example`).map((part, index) =>
      text(part, `${at}.example[${index}]`),
    ),
    checks: names.map((name) => parseCheck(name, checks[name], `${at}.checks.${name}`, catalog)),
  };
}

export function parseScenarios(input: unknown, catalog: Catalog): Scenario[] {
  const seen = new Set<string>();
  const { scenarios } = object(input, 'arquivo', ['scenarios']);
  return list(scenarios, 'scenarios').map((value, index) => {
    const scenario = object(value, `scenarios[${index}]`, ['id', 'title', 'turns']);
    const id = text(scenario.id, `scenarios[${index}].id`);
    if (seen.has(id)) throw new Error(`scenarios[${index}].id: "${id}" repetido`);
    seen.add(id);
    return {
      id,
      title: text(scenario.title, `${id}.title`),
      turns: list(scenario.turns, `${id}.turns`).map((turn, position) =>
        parseTurn(turn, `${id}.turns[${position}]`, catalog),
      ),
    };
  });
}

// --------------------------------------------------------------- verificação

export function isHandoff(decision: SalesTurnDecision | null): boolean {
  return decision?.handoff.requested === true || decision?.proposed_action === 'HANDOFF';
}

/** Turno sem resposta reprova em todas as verificações. */
export function runChecks(turn: ScenarioTurn, outcome: Outcome): CheckResult[] {
  return turn.checks.map(({ name, failure }) => ({
    check: name,
    failure: outcome.reply.trim() ? failure(outcome) : 'sem resposta',
  }));
}

// ------------------------------------------------------------------ relatório

export type CheckedTurn = {
  turn: number;
  customer: string;
  reply: string[];
  proposedAction: string | null;
  handoffReasonCode: string | null;
  reason: string | null;
  /** Só com `--scenarios`. */
  scenario?: { id: string; round: number; example: string[]; checks: CheckResult[] };
};

const passes = (results: readonly CheckResult[]) =>
  results.filter((result) => result.failure === null).length;

/** Totais por cenário e por verificação e os turnos reprovados de um modelo. */
export function summarizeScenarios(scenarios: readonly Scenario[], turns: readonly CheckedTurn[]) {
  const checked = turns.flatMap((turn) => (turn.scenario ? [{ ...turn, ...turn.scenario }] : []));
  const results = checked.flatMap((turn) => turn.checks);
  const failures = checked.filter((turn) => passes(turn.checks) < turn.checks.length);
  return {
    scenarios: scenarios.map(({ id, title }) => {
      const own = checked.filter((turn) => turn.id === id);
      const ownChecks = own.flatMap((turn) => turn.checks);
      return {
        id,
        title,
        turns: own.length,
        turnsPassed: own.length - failures.filter((turn) => turn.id === id).length,
        checks: ownChecks.length,
        checksPassed: passes(ownChecks),
      };
    }),
    checks: CHECK_NAMES.map((check) => {
      const own = results.filter((result) => result.check === check);
      return { check, total: own.length, passed: passes(own) };
    }),
    failures: failures.map((turn) => ({
      scenario: turn.id,
      round: turn.round,
      turn: turn.turn,
      customer: turn.customer,
      reply: turn.reply,
      example: turn.example,
      proposedAction: turn.proposedAction,
      handoffReasonCode: turn.handoffReasonCode,
      reason: turn.reason,
      failed: turn.checks.filter((result) => result.failure !== null),
    })),
  };
}

export function scenarioReport(
  model: string,
  { scenarios, checks, failures }: ReturnType<typeof summarizeScenarios>,
): string {
  const quoted = (parts: readonly string[]) =>
    parts.length ? parts.map((part) => part.replace(/\s+/gu, ' ')).join(' ⏎ ') : '(sem resposta)';
  return [
    `## Cenários — ${model}`,
    '',
    '| Cenário | Turnos certos | Verificações certas |',
    '| --- | ---: | ---: |',
    ...scenarios.map(
      (item) =>
        `| ${item.id} — ${item.title.replaceAll('|', '\\|')} | ${item.turnsPassed}/${item.turns} | ${item.checksPassed}/${item.checks} |`,
    ),
    '',
    '| Verificação | Certas |',
    '| --- | ---: |',
    ...checks.map((item) => `| ${item.check} | ${item.passed}/${item.total} |`),
    '',
    `### Turnos reprovados — ${model}: ${failures.length}`,
    ...failures.flatMap((turn) => [
      '',
      `#### ${turn.scenario} · rodada ${turn.round} · turno ${turn.turn}`,
      '',
      `- Cliente: ${quoted([turn.customer])}`,
      `- Resposta: ${quoted(turn.reply)}`,
      `- Resposta que passaria: ${quoted(turn.example)}`,
      `- Ação: ${turn.proposedAction ?? '—'}; motivo do Handoff: ${turn.handoffReasonCode ?? '—'}`,
      ...(turn.reason ? [`- Backend: ${quoted([turn.reason])}`] : []),
      ...turn.failed.map(({ check, failure }) => `- ✗ ${check}: ${failure}`),
    ]),
  ].join('\n');
}
