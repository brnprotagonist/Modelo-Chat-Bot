import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type PendingSubject } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { acceptSalesDecision, RejectedDecisionError } from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Turnos reais das baterias ao vivo de 22 e 23/12/2026 com o deepseek-v4.1-flash.
 * Cada conversa repete o que o cliente escreveu, o que o modelo respondeu e, em
 * `sent`, o que saiu quando foi diferente.
 */
type RecordedTurn = {
  customer: string;
  reply: string[];
  sent?: string[];
  pending?: PendingSubject[];
  stage?: string;
  /** Campos da decisão que fogem do padrão de `recordedDecision`. */
  decision?: Record<string, unknown>;
  /** O que sai quando uma trava de estilo muda a abertura da fala. */
  accepted?: string[];
  /**
   * `sent`: a fala do modelo está certa e precisa sair. `refused`: ela diz um valor
   * errado e não pode sair. `backend`: outra regra já troca a fala, sem relação com preço.
   */
  expected: 'sent' | 'refused' | 'backend';
};
type Conversation = { battery: string; scenario: string; turns: RecordedTurn[] };
type Catalog = NonNullable<ContextPack['approved_catalog']>;

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { company_configuration: companyConfiguration } = read(
  '../../../docs/evals/petshop/petshop-assistant.json',
) as { company_configuration: { catalogEntries: Catalog } };
const conversations = read('./fixtures/petshop-live-decisions.json') as Conversation[];

// Especificador em variável: os scripts ficam fora do `rootDir` de apps/api.
const scenariosSpecifier = '../../../scripts/petshop-scenarios.js';
const { inventedPrices } = await vi.importActual<{
  inventedPrices: (reply: string, catalog: Catalog) => string[];
}>(scenariosSpecifier);

const recordedDecision = ({ reply, decision }: RecordedTurn) => ({
  reply_parts: reply,
  intent: 'ATENDIMENTO',
  commercial_stage: 'Em atendimento',
  contact_stage: 'Em atendimento',
  temperature: 'MORNO',
  signals: [],
  classification_reason: 'Turno gravado na bateria ao vivo.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['catalog:owner-approved'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Seguir a conversa.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
  ...decision,
});

function contextAt(turns: readonly RecordedTurn[], at: number): Promise<ContextPack> {
  const { customer, pending = [], stage = 'Em atendimento' } = turns[at]!;
  const messages = [
    ...turns
      .slice(0, at)
      .flatMap((turn) => [
        { direction: 'INBOUND' as const, body: turn.customer },
        ...(turn.sent ?? turn.reply).map((body) => ({ direction: 'OUTBOUND' as const, body })),
      ]),
    { direction: 'INBOUND' as const, body: customer },
  ];
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: at === 0 ? 'FIRST_CONTACT' : 'KNOWN_CONTACT', stage },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: messages.map((message, index) => ({
        ...message,
        sentAt: new Date(Date.UTC(2026, 11, 23, 4, index)),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      loadOpenPendencies: async () => pending.map((subject) => ({ subject, since: new Date(0) })),
    },
  );
}

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
async function replay(turns: readonly RecordedTurn[], at: number): Promise<SalesTurnDecision> {
  const context = await contextAt(turns, at);
  try {
    return (await acceptSalesDecision(async () => recordedDecision(turns[at]!), context)).decision;
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

/** Juntar duas bolhas ou tirar os dois-pontos de uma pergunta não muda a fala. */
const words = (parts: readonly string[]) =>
  parts
    .join(' ')
    .replace(/[\s.,:]+/g, ' ')
    .trim();

const recorded = conversations.flatMap(({ battery, scenario, turns }) =>
  turns.map((turn, at) => ({
    ...turn,
    name: `${battery} ${scenario} t${at + 1}: ${turn.customer}`,
    replay: () => replay(turns, at),
  })),
);
const expecting = (expected: RecordedTurn['expected']) =>
  recorded.filter((turn) => turn.expected === expected);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('replay das baterias ao vivo do petshop', () => {
  it('tem turnos de cada tipo para conferir', () => {
    expect(expecting('sent').length).toBeGreaterThan(40);
    expect(expecting('refused').length).toBeGreaterThan(5);
  });

  it.each(expecting('sent'))('envia a resposta certa — $name', async (turn) => {
    expect(words((await turn.replay()).reply_parts)).toBe(words(turn.accepted ?? turn.reply));
  });

  it.each(expecting('refused'))('recusa o valor errado — $name', async ({ reply, replay }) => {
    expect(words((await replay()).reply_parts)).not.toBe(words(reply));
  });

  it.each(recorded)('só cita preço do catálogo — $name', async ({ replay }) => {
    const { reply_parts } = await replay();
    expect(inventedPrices(reply_parts.join('\n'), companyConfiguration.catalogEntries)).toEqual([]);
  });
});
