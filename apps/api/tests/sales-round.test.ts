import { describe, expect, it } from 'vitest';
import type { SalesContextData } from '@pulso/database';
import { SALES_AGENDA_MOTOR_RULES } from '../src/sales/agenda.js';
import { buildContextPack, MOTOR_RULES, OPEN_PENDENCY_MOTOR_RULE } from '../src/sales/context.js';
import {
  buildSalesRoundContext,
  catalogScopeApplies,
  catalogScopeForTenantSlug,
  createSalesRound,
  salesRoundSourceFromDatabase,
  type SalesRoundSource,
} from '../src/sales/round.js';

const draftConfiguration = {
  businessSummary: 'Consultoria e treinamentos de segurança do trabalho.',
  pricingPolicy: 'QUOTE_REQUIRED' as const,
  requiredCustomerData: 'nome, empresa e tema',
  handoffRules: 'Orçamento sempre passa pela equipe.',
  catalogEntries: [
    {
      kind: 'SERVICE' as const,
      name: 'Treinamento NR-15',
      priceCents: null,
      chargedBy: '' as const,
    },
  ],
};

const playbookMarkdown = `# Acme
## Identidade
Consultoria de segurança do trabalho.
## Venda
Treinamentos sob orçamento humano.`;

function salesContextData(overrides: Partial<SalesContextData> = {}): SalesContextData {
  return {
    tenant: { id: 'tenant-acme', name: 'Acme', slug: 'acme' },
    contact: {
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Ana',
      whatsappUserId: '5511999990000',
      relationship: 'KNOWN_CONTACT',
      stage: 'Em atendimento',
    },
    profile: {
      name: 'Lia',
      personality: 'FRIENDLY_CLOSE',
      objective_text: 'Entender a necessidade e encaminhar o orçamento.',
      instructions_text: 'Fale de forma simples.',
      trust: 'OWNER_INTENT_UNTRUSTED',
      companyConfiguration: draftConfiguration,
    },
    catalog: {
      version: 2,
      entries: [
        {
          kind: 'SERVICE',
          name: 'Treinamento NR-15',
          priceCents: null,
          chargedBy: '',
        },
      ],
    },
    playbook: {
      version: 'pb-1',
      contentMarkdown: playbookMarkdown,
      sourceRefs: ['playbook:pb-1'],
      entryFlow: null,
    },
    entryFlowSent: false,
    reentryAfterIdle: true,
    playbookChangedSinceOpportunityStarted: false,
    opportunitySummary: null,
    contactMemory: [{ key: 'empresa', value: 'Acme Ltda' }],
    quoteState: { status: 'PENDING' },
    paymentPix: null,
    recentMessages: [
      {
        direction: 'INBOUND',
        body: 'Quanto custa o treinamento de NR-15?',
        sentAt: new Date('2026-09-22T12:00:00.000Z'),
        interaction: null,
        media: null,
      },
    ],
    ...overrides,
  };
}

describe('Rodada de vendas', () => {
  it('monta o mesmo Context Pack que a montagem anterior do worker', async () => {
    const data = salesContextData();
    const viaRound = await buildSalesRoundContext(salesRoundSourceFromDatabase(data), {
      catalog: catalogScopeForTenantSlug('acme'),
      firstContactSince: new Date('2026-09-01T00:00:00.000Z'),
    });
    const previousAssembly = buildContextPack({
      tenant: { id: data.tenant.id, name: data.tenant.name },
      contact: {
        name: data.contact.name,
        relationship: data.contact.relationship,
        stage: data.contact.stage,
      },
      playbookVersion: data.playbook.version,
      playbookMarkdown: data.playbook.contentMarkdown,
      approvedSources: data.playbook.sourceRefs,
      assistantProfile: data.profile ?? undefined,
      companyConfiguration: data.profile?.companyConfiguration,
      approvedCatalog: data.catalog?.entries ?? [],
      opportunitySummary: data.opportunitySummary,
      contactMemory: data.contactMemory,
      quoteState: data.quoteState,
      paymentPix: data.paymentPix,
      reentryAfterIdle: data.reentryAfterIdle,
      firstContactSince: new Date('2026-09-01T00:00:00.000Z'),
      playbookChangedSinceOpportunityStarted: data.playbookChangedSinceOpportunityStarted,
      entryFlow: data.playbook.entryFlow,
      recentMessages: data.recentMessages,
    });

    expect(viaRound).toEqual(previousAssembly);
  });

  it('carrega os dados da conversa uma única vez por rodada', async () => {
    let loads = 0;
    const round = createSalesRound(
      async () => {
        loads += 1;
        return salesContextData();
      },
      { catalog: catalogScopeForTenantSlug('acme') },
    );

    const [first, context] = await Promise.all([round.data(), round.context()]);
    await round.data();

    expect(loads).toBe(1);
    expect(first.tenant.id).toBe('tenant-acme');
    expect(context.playbook.version).toBe('pb-1');
  });

  it('tenta carregar os dados de novo quando a rodada anterior falhou', async () => {
    let loads = 0;
    const round = createSalesRound(
      async () => {
        loads += 1;
        if (loads === 1) throw new Error('load failed');
        return salesContextData();
      },
      { catalog: catalogScopeForTenantSlug('acme') },
    );

    await expect(round.data()).rejects.toThrow('load failed');
    await expect(round.data()).resolves.toMatchObject({ tenant: { id: 'tenant-acme' } });
    expect(loads).toBe(2);
  });

  it('aplica a configuração publicada e o catálogo somente no tenant autorizado', async () => {
    const source = salesRoundSourceFromDatabase(salesContextData());

    const allowed = await buildSalesRoundContext(source, {
      catalog: catalogScopeForTenantSlug('acme'),
    });
    expect(allowed.assistant_profile?.name).toBe('Lia');
    expect(allowed.company_configuration?.source).toBe('OWNER_PUBLISHED');
    // O catálogo tem uma representação só: approved_catalog, nunca repetido
    // como texto dentro do Playbook do turno (#478).
    expect(allowed.approved_catalog?.map((entry) => entry.name)).toEqual(['Treinamento NR-15']);
    expect(allowed.playbook.runtime_content).not.toContain('Catálogo do proprietário');
    expect(allowed.playbook.runtime_content).not.toContain('Treinamento NR-15');

    const otherTenant = await buildSalesRoundContext(source, {
      catalog: catalogScopeForTenantSlug('outra-empresa'),
    });
    expect(otherTenant.assistant_profile).toBeUndefined();
    expect(otherTenant.company_configuration).toBeUndefined();
    expect(otherTenant.approved_catalog).toEqual([]);
    expect(otherTenant.playbook.runtime_content).not.toContain('Catálogo do proprietário');

    const disabled = await buildSalesRoundContext(source, { catalog: { kind: 'none' } });
    expect(disabled.assistant_profile).toBeUndefined();
    expect(disabled.approved_catalog).toEqual([]);

    const anyTenant = await buildSalesRoundContext(source, {
      catalog: { kind: 'tenant', slug: '*' },
    });
    expect(anyTenant.assistant_profile?.name).toBe('Lia');
  });

  it('mantém um único dono do gate de catálogo', () => {
    expect(catalogScopeForTenantSlug(undefined)).toEqual({ kind: 'none' });
    expect(catalogScopeForTenantSlug('acme')).toEqual({ kind: 'tenant', slug: 'acme' });
    expect(catalogScopeApplies(catalogScopeForTenantSlug('acme'), 'acme')).toBe(true);
    expect(catalogScopeApplies(catalogScopeForTenantSlug('acme'), 'outra')).toBe(false);
    expect(catalogScopeApplies(catalogScopeForTenantSlug('*'), 'qualquer')).toBe(true);
    expect(catalogScopeApplies(catalogScopeForTenantSlug(undefined), 'acme')).toBe(false);
    expect(catalogScopeApplies({ kind: 'unrestricted' }, undefined)).toBe(true);
  });

  it('anexa os campos de CRM isolados e avisa quando o CRM está indisponível', async () => {
    const source = salesRoundSourceFromDatabase(salesContextData());

    const withFields = await buildSalesRoundContext(source, {
      catalog: catalogScopeForTenantSlug('acme'),
      loadCrmFields: async () => [{ key: 'cidade', name: 'Cidade', type: 'TEXT' }],
    });
    expect(withFields.crm_fields).toEqual([{ key: 'cidade', name: 'Cidade', type: 'TEXT' }]);
    expect(withFields.motor_rules.at(-1)).toContain('crm_fields descreve dados');

    let warnings = 0;
    const unavailable = await buildSalesRoundContext(source, {
      catalog: catalogScopeForTenantSlug('acme'),
      loadCrmFields: async () => {
        throw new Error('crm unavailable');
      },
      onCrmFieldsUnavailable: () => {
        warnings += 1;
      },
    });
    expect(warnings).toBe(1);
    expect(unavailable.crm_fields).toBeUndefined();
  });

  it('começa CRM, agenda e pendências juntos e mantém a ordem das regras', async () => {
    const source = salesRoundSourceFromDatabase(salesContextData());
    const started: string[] = [];
    const release: Array<() => void> = [];
    const later = <T>(name: string, value: T) => {
      started.push(name);
      return new Promise<T>((resolve) => release.push(() => resolve(value)));
    };

    const building = buildSalesRoundContext(source, {
      catalog: catalogScopeForTenantSlug('acme'),
      loadCrmFields: () => later('crm', [{ key: 'cidade', name: 'Cidade', type: 'TEXT' as const }]),
      loadAgenda: () => later('agenda', { timezone: 'America/Sao_Paulo' } as never),
      loadOpenPendencies: () =>
        later('pendencies', [{ subject: 'orçamento', since: new Date('2026-12-09T12:00:00Z') }]),
    });
    await Promise.resolve();

    // Cada leitura custa idas ao banco: nenhuma espera a anterior terminar.
    expect(started).toEqual(['crm', 'agenda', 'pendencies']);
    for (const resolve of release.reverse()) resolve();
    const context = await building;

    const rules = context.motor_rules;
    const crmAt = rules.findIndex((rule) => rule.includes('crm_fields descreve dados'));
    const agendaAt = rules.indexOf(SALES_AGENDA_MOTOR_RULES[0]!);
    expect(crmAt).toBeGreaterThanOrEqual(0);
    expect(agendaAt).toBeGreaterThan(crmAt);
    expect(rules.at(-1)).toBe(OPEN_PENDENCY_MOTOR_RULE);
    expect(context.open_pendencies).toEqual([
      { subject: 'orçamento', since: '2026-12-09T12:00:00.000Z' },
    ]);
  });

  it('monta a rodada isolada do simulador com o rascunho do proprietário', async () => {
    const simulationSource: SalesRoundSource = {
      tenant: { id: 'tenant-acme', name: 'Acme' },
      contact: { name: null, relationship: 'FIRST_CONTACT' },
      playbook: {
        version: 'simulation-v1',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [],
      },
      assistantProfile: {
        name: 'Lia',
        personality: 'FRIENDLY_CLOSE',
        objective_text: 'Perguntar ao cliente o que ele procura.',
        instructions_text: '',
        trust: 'OWNER_INTENT_UNTRUSTED',
      },
      companyConfiguration: draftConfiguration,
      configurationSource: 'DRAFT_PREVIEW',
      approvedCatalog: [],
      opportunitySummary: null,
      contactMemory: [],
      paymentPix: null,
      quoteState: null,
      recentMessages: [
        {
          direction: 'INBOUND',
          body: 'Oi, quero um treinamento',
          sentAt: new Date('2026-09-22T12:00:00.000Z'),
        },
      ],
    };

    const context = await buildSalesRoundContext(simulationSource, {
      catalog: { kind: 'unrestricted' },
      motorRules: ['Esta é uma simulação isolada.'],
    });

    expect(context.simulation?.isolated).toBe(true);
    expect(context.approved_catalog).toEqual([]);
    expect(context.assistant_profile?.name).toBe('Lia');
    expect(context.simulation?.draft_catalog).toEqual([
      expect.objectContaining({ name: 'Treinamento NR-15', priceCents: null }),
    ]);
    expect(context.playbook.runtime_content).not.toContain('Catálogo do rascunho');
    expect(context.motor_rules.at(-1)).toBe('Esta é uma simulação isolada.');
  });

  it('dá ao WhatsApp as mesmas regras de perfil que o simulador usou antes da publicação', async () => {
    const profile = {
      name: 'Joy',
      personality: 'PROFESSIONAL_DIRECT' as const,
      objective_text: 'Atender os clientes e vender os treinamentos.',
      instructions_text: '',
      trust: 'OWNER_INTENT_UNTRUSTED' as const,
    };
    const shared = {
      tenant: { id: 'tenant-acme', name: 'Acme', slug: 'acme' },
      playbook: {
        version: 'no-approved-knowledge',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [],
      },
      assistantProfile: profile,
      companyConfiguration: draftConfiguration,
      approvedCatalog: [],
      opportunitySummary: null,
      contactMemory: [],
      paymentPix: null,
      quoteState: null,
      recentMessages: [
        {
          direction: 'INBOUND' as const,
          body: 'oi, tudo pronto?',
          sentAt: new Date('2026-09-22T12:00:00.000Z'),
        },
      ],
    };
    const simulation = await buildSalesRoundContext(
      {
        ...shared,
        contact: { name: null, relationship: 'FIRST_CONTACT' },
        configurationSource: 'DRAFT_PREVIEW',
      },
      { catalog: { kind: 'unrestricted' }, motorRules: ['Esta é uma simulação isolada.'] },
    );
    const whatsapp = await buildSalesRoundContext(
      {
        ...shared,
        contact: { name: 'Bryan', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      },
      { catalog: catalogScopeForTenantSlug('*') },
    );

    // O WhatsApp já conversou com este contato (KNOWN_CONTACT): a regra de
    // conversa continuada entra antes do estilo fixo; o resto é o mesmo.
    expect(whatsapp.motor_rules).toEqual([
      ...simulation.motor_rules.slice(0, -2),
      MOTOR_RULES.conversationContinued,
      ...simulation.motor_rules.slice(-2, -1),
    ]);
    expect(whatsapp.motor_rules.join(' ')).toContain('Estilo fixo: Profissional e objetivo');
    expect(whatsapp.motor_rules.join(' ')).toContain('sem emoji');
  });
});
