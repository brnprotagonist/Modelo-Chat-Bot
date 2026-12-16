import type { PendingSubject } from '@pulso/database';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import type { ClientEvalSuite } from '../src/evals.js';
import type { ContextPack } from '../src/sales/contracts.js';
import { buildSalesRoundContext, type SalesRoundSource } from '../src/sales/round.js';
import { batteryPlaybookMarkdown } from './bateria-clientes-runner.js';

/**
 * Context Pack de um cenário da bateria de clientes, montado pelo
 * `buildSalesRoundContext` como no worker real, sem banco e sem rede.
 *
 * Serve para medir o tamanho do turno (fixture BL-001 de 08/12/2026) e para
 * provar que as regras por turno só entram quando o dado existe. A agenda e a
 * pendência aberta são opcionais porque encarecem o pacote: o teste de
 * economia usa o pior caso, com as duas.
 */

export const EVAL_CONTEXT_NOW = new Date('2026-12-01T12:00:00.000Z');

export type EvalContextOptions = {
  scenarioId: string;
  /** Inclui a agenda com 3 horários, como o worker quando o Google está ligado. */
  withAgenda?: boolean;
  /** Assunto em espera com o dono; `null` omite a pendência e sua regra. */
  openPendency?: PendingSubject | null;
};

function fixtureOf(suite: ClientEvalSuite) {
  if (!suite.fixture) throw new Error(`suite ${suite.client} has no fixture`);
  return suite.fixture;
}

function catalogOf(suite: ClientEvalSuite): NonNullable<ContextPack['approved_catalog']> {
  return fixtureOf(suite).catalog.map((entry) => ({
    kind: entry.kind,
    name: entry.name,
    priceCents: entry.priceCents,
    chargedBy: entry.chargedBy,
    ...(entry.durationDays == null ? {} : { durationDays: entry.durationDays }),
  }));
}

function pixKeyType(kind: 'EMAIL' | 'PHONE' | 'CPF_CNPJ' | 'RANDOM') {
  return kind === 'CPF_CNPJ' ? ('CNPJ' as const) : kind;
}

function priceLabel(priceCents: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    priceCents / 100,
  );
}

export function evalScenarioSource(suite: ClientEvalSuite, scenarioId: string): SalesRoundSource {
  const fixture = fixtureOf(suite);
  const scenario = suite.scenarios.find((item) => item.id === scenarioId);
  if (!scenario) throw new Error(`suite ${suite.client} has no scenario ${scenarioId}`);
  const message = scenario.input.turns?.[0]?.message ?? scenario.input.messages?.[0];
  if (!message) throw new Error(`scenario ${scenarioId} has no customer message`);
  const catalog = catalogOf(suite);
  return {
    tenant: {
      id: `eval-${fixture.tenant_slug}`,
      name: fixture.tenant_name,
      slug: fixture.tenant_slug,
    },
    contact: { name: null, relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    playbook: {
      version: suite.playbookVersion,
      contentMarkdown: batteryPlaybookMarkdown(suite),
      sourceRefs: [],
      entryFlow: null,
    },
    assistantProfile: {
      name: 'Assistente',
      personality: 'FRIENDLY_CLOSE',
      objective_text: 'Vender e atender bem.',
      instructions_text: '',
      trust: 'OWNER_INTENT_UNTRUSTED',
    },
    companyConfiguration: {
      businessSummary: `${fixture.tenant_name} — bateria de clientes.`,
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Nome e telefone.',
      handoffRules: 'Chamar uma pessoa para condições fora da política comercial.',
      catalogEntries: catalog,
      commercialPolicy: fixture.commercial_policy,
    },
    approvedCatalog: catalog,
    opportunitySummary: null,
    contactMemory: [],
    quoteState: null,
    approvedQuote: null,
    paymentPix: fixture.agenda
      ? {
          label: fixture.agenda.pix.label,
          keyType: pixKeyType(fixture.agenda.pix.key_type),
          key: fixture.agenda.pix.key,
          recipientName: fixture.agenda.pix.recipient_name,
        }
      : null,
    reentryAfterIdle: false,
    playbookChangedSinceOpportunityStarted: false,
    recentMessages: [{ direction: 'INBOUND', body: message, sentAt: EVAL_CONTEXT_NOW }],
  };
}

export function evalFixtureAgenda(
  suite: ClientEvalSuite,
): NonNullable<ContextPack['agenda']> | null {
  const fixture = fixtureOf(suite);
  if (!fixture.agenda) return null;
  const service = fixture.agenda.services[0];
  if (!service) return null;
  const catalogItem = catalogOf(suite).find((entry) => entry.name === service.name);
  return {
    services: [
      {
        catalogItemId: agendaCatalogItemId(service.name),
        name: service.name,
        durationMinutes: service.duration_minutes,
        price:
          catalogItem?.priceCents == null
            ? 'Preço não informado'
            : priceLabel(catalogItem.priceCents),
        offeredSlots: [
          { start: '2026-12-02T12:30:00.000Z', label: 'amanhã às 09:30' },
          { start: '2026-12-02T13:00:00.000Z', label: 'amanhã às 10:00' },
          { start: '2026-12-02T13:30:00.000Z', label: 'amanhã às 10:30' },
        ],
      },
    ],
    pixHoldMinutes: fixture.agenda.pix_hold_minutes,
    pixKey: fixture.agenda.pix.key,
    openReservation: null,
  };
}

export async function buildEvalScenarioContext(
  suite: ClientEvalSuite,
  options: EvalContextOptions,
): Promise<ContextPack> {
  const agenda = options.withAgenda ? evalFixtureAgenda(suite) : null;
  return buildSalesRoundContext(evalScenarioSource(suite, options.scenarioId), {
    catalog: { kind: 'unrestricted' },
    ...(agenda ? { loadAgenda: async () => agenda } : {}),
    ...(options.openPendency
      ? {
          loadOpenPendencies: async () => [
            { subject: options.openPendency!, since: EVAL_CONTEXT_NOW },
          ],
        }
      : {}),
  });
}
