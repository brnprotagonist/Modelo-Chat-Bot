import type { AiUsageMeasurement, PendingSubject } from '@pulso/database';
import { z } from 'zod';
import type { CommercialPolicy, CompanyConfiguration } from '../assistant-company.js';

const entryButtonSchema = z
  .object({
    id: z.string().trim().min(1).max(256),
    title: z.string().trim().min(1).max(20),
  })
  .strict();

const entryMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('text'),
      body: z.string().trim().min(1).max(600),
    })
    .strict(),
  z
    .object({
      type: z.literal('reply_buttons'),
      body: z.string().trim().min(1).max(600),
      buttons: z.array(entryButtonSchema).min(1).max(3),
    })
    .strict(),
]);

export const entryFlowDecisionSchema = z
  .object({
    kind: z.literal('ENTRY_FLOW'),
    playbook_version: z.string().min(1).max(120),
    messages: z.array(entryMessageSchema).min(1).max(3),
  })
  .strict();

export const sessionReentryDecisionSchema = z
  .object({
    kind: z.literal('SESSION_REENTRY'),
    messages: z
      .array(
        z
          .object({
            type: z.literal('text'),
            body: z.string().trim().min(1).max(600),
          })
          .strict(),
      )
      .length(1),
  })
  .strict();

/**
 * Limites dos textos livres da decisão do turno. O schema avisa o modelo
 * (structured output) e o parser corta o excesso sem recusar o turno, porque
 * nem todo provedor aplica `maxLength`.
 */
export const DECISION_TEXT_LIMIT = {
  /** Rótulo, motivo, Etapa, ação ou identificador: uma linha curta. */
  LABEL: 120,
  /** Observação ou nota que o dono lê dentro do turno. */
  NOTE: 300,
  /** Resumo do dono: limite já decidido em 280 (#430). */
  OWNER_SUMMARY: 280,
} as const;

/**
 * Limite de cada bolha do cliente e de bolhas por turno no schema estrito. O
 * schema enviado à Eve não repete esses limites (a Eve descarta o `final_output`
 * inteiro quando o argumento viola o formato); o normalizador divide e corta o
 * excesso antes do parse, sem recusar o turno.
 */
export const REPLY_PART_LIMIT = 600;
export const REPLY_PARTS_LIMIT = 3;

/** Texto livre com o limite de tamanho visível para o modelo. */
function limitedText(limit: number, options: { trim?: boolean; min?: number } = {}) {
  const base = options.trim ? z.string().trim() : z.string();
  return (options.min ? base.min(options.min) : base)
    .max(limit)
    .describe(`Até ${limit} caracteres.`);
}

const keyValueSchema = z
  .object({
    key: limitedText(DECISION_TEXT_LIMIT.LABEL, { min: 1 }),
    value: limitedText(DECISION_TEXT_LIMIT.NOTE),
  })
  .strict();

/**
 * Etapas que a IA pode gravar. `Comprou` fica de fora: só o botão
 * Confirmar pagamento, com autorização no backend, confirma a compra.
 */
export const AI_CONTACT_STAGES = [
  'Novo',
  'Em atendimento',
  'Aguardando orçamento',
  'Orçamento enviado',
  'Aguardando pagamento',
  'Comprovante enviado',
  'Sem interesse',
] as const;

/**
 * Motivos fechados de Handoff (decisão do Brian em 01/12/2026). O modelo só
 * leva um assunto ao dono por um destes motivos; qualquer outro pedido de
 * Handoff vira resposta de venda determinística, sem Pendência.
 */
export const HANDOFF_REASON_CODES = [
  /** Cliente pede para falar com uma pessoa. */
  'CUSTOMER_ASKED_PERSON',
  /** Condição fora da política comercial: desconto, parcelamento, sinal. */
  'COMMERCIAL_POLICY_EXCEPTION',
  /** Reclamação, reembolso ou ameaça de cancelar. */
  'COMPLAINT_OR_REFUND',
  /** Remarcar ou cancelar depois do pagamento. */
  'PAID_RESCHEDULE_OR_CANCEL',
  /** Comprovante para conferir. */
  'PAYMENT_RECEIPT',
  /** Orçamento de algo que o catálogo não cobre. */
  'UNCATALOGUED_QUOTE',
  /** Pergunta que a IA não sabe responder: Pendência leve, não cala a IA. */
  'UNANSWERED_QUESTION',
] as const;

export type HandoffReasonCode = (typeof HANDOFF_REASON_CODES)[number];

/**
 * Dados mínimos coletados antes do orçamento fora do catálogo. A IA pergunta um
 * por turno e repete o que o cliente já respondeu; o backend monta o resumo do
 * orçamento só a partir daqui, sem inferir nada (#461).
 */
/** Dado curto do orçamento (quantidade, medida, data): um valor, não uma frase. */
export const QUOTE_REQUEST_TEXT_LIMIT = 80;

export const quoteRequestSchema = z
  .object({
    item: limitedText(DECISION_TEXT_LIMIT.LABEL, { trim: true, min: 1 }),
    quantity: limitedText(QUOTE_REQUEST_TEXT_LIMIT, { trim: true, min: 1 }).nullable(),
    measurements: limitedText(QUOTE_REQUEST_TEXT_LIMIT, { trim: true, min: 1 }).nullable(),
    photo_received: z.boolean(),
    desired_date: limitedText(QUOTE_REQUEST_TEXT_LIMIT, { trim: true, min: 1 }).nullable(),
  })
  .strict();

export type QuoteRequestDetails = z.infer<typeof quoteRequestSchema>;

export const salesTurnDecisionSchema = z
  .object({
    reply_parts: z
      .array(z.string().trim().min(1).max(REPLY_PART_LIMIT))
      .min(1)
      .max(REPLY_PARTS_LIMIT),
    intent: limitedText(DECISION_TEXT_LIMIT.LABEL, { min: 1 }),
    commercial_stage: limitedText(DECISION_TEXT_LIMIT.LABEL, { min: 1 }),
    contact_stage: z.enum(AI_CONTACT_STAGES).optional(),
    temperature: z.enum(['FRIO', 'MORNO', 'QUENTE']),
    signals: z.array(limitedText(DECISION_TEXT_LIMIT.LABEL)).max(12),
    classification_reason: limitedText(DECISION_TEXT_LIMIT.LABEL, { min: 1 }),
    /**
     * Resumo curto para o dono. O guard em `validateSalesDecision` remove o
     * valor maior que 280 caracteres ou com termo interno sem rejeitar a
     * decisão; por isso o schema base não limita o tamanho. O schema do
     * modelo (`salesDecisionSchemaForContext`) exige até 280.
     */
    owner_summary: z.string().trim().optional(),
    objection: limitedText(DECISION_TEXT_LIMIT.LABEL).nullable(),
    facts_learned: z.array(keyValueSchema).max(20),
    media_observations: z.array(limitedText(DECISION_TEXT_LIMIT.NOTE)).max(20),
    knowledge_sources_used: z.array(limitedText(DECISION_TEXT_LIMIT.NOTE)).max(20),
    knowledge_status: z.enum(['SUFFICIENT', 'GAP', 'CONFLICT']),
    missing_required_fields: z.array(limitedText(DECISION_TEXT_LIMIT.LABEL)).max(20),
    next_best_action: limitedText(DECISION_TEXT_LIMIT.LABEL, { min: 1 }),
    proposed_action: z.enum(['REPLY_ONLY', 'REQUEST_QUOTE', 'HANDOFF', 'NONE']),
    /**
     * O cliente está apenas cobrando o assunto em espera ("e aí?", "alguém
     * pode me responder?", o valor do orçamento pendente). Com Pendência
     * aberta, o backend troca a resposta pela mensagem fixa de espera (#459).
     * Opcional para decisões antigas continuarem válidas.
     */
    chasing_pending_subject: z.boolean().optional(),
    /**
     * Pedido claramente fora do ramo da empresa no Context Pack/Playbook
     * (ex.: "lavagem de carro" numa consultoria de segurança do trabalho) ou
     * mensagem para o número errado. Com `true`, o backend derruba
     * `quote_request`/Handoff/agenda, responde só com a recusa curta e não
     * muda a Etapa. Ausente vale `false`, para decisões antigas continuarem
     * válidas: na dúvida, ou com item no Playbook/catálogo, vale o orçamento
     * fora do catálogo de sempre.
     */
    out_of_scope: z
      .boolean()
      .optional()
      .describe(
        'true somente quando o pedido não tem relação com o ramo da empresa ou a mensagem é para outro número; na dúvida, false.',
      ),
    /**
     * Dados do orçamento fora do catálogo coletados na conversa. `null`/ausente
     * quando o turno não pede orçamento; o resumo do dono é montado a partir
     * destes campos, nunca do texto livre do modelo (#461).
     */
    quote_request: quoteRequestSchema.nullable().optional(),
    handoff: z
      .object({
        requested: z.boolean(),
        /** Motivo legível para o dono; nunca é enviado ao cliente. */
        reason: limitedText(DECISION_TEXT_LIMIT.LABEL).nullable(),
        /**
         * Motivo fechado deste Handoff. Ausente em decisões antigas e quando o
         * modelo propõe um motivo fora da lista: o backend troca a resposta por
         * uma resposta de venda, sem Pendência.
         */
        reason_code: z.string().trim().max(120).nullable().optional(),
      })
      .strict(),
    /**
     * Ação de agenda do turno. Opcional para toda decisão antiga continuar
     * válida; `slotStart` sempre copiado de `agenda.offeredSlots[].start`.
     */
    agendaAction: z
      .discriminatedUnion('type', [
        z
          .object({
            type: z.literal('reserve'),
            catalogItemId: z.string().trim().min(1).max(120),
            slotStart: z.string().trim().min(1).max(40),
          })
          .strict(),
        z.object({ type: z.literal('cancel') }).strict(),
        z
          .object({
            type: z.literal('reschedule'),
            catalogItemId: z.string().trim().min(1).max(120),
            slotStart: z.string().trim().min(1).max(40),
          })
          .strict(),
      ])
      .nullable()
      .optional(),
    memory_updates: z.array(keyValueSchema).max(20),
    opportunity_updates: z.array(keyValueSchema).max(20),
  })
  .strict();

export type SalesTurnDecision = z.infer<typeof salesTurnDecisionSchema>;

export type ContactRelationship = 'FIRST_CONTACT' | 'KNOWN_CONTACT' | 'CLIENT';

export type QuoteContextState = {
  status: 'PENDING' | 'APPROVED' | 'SENT' | 'REVALIDATION_REQUIRED' | 'CANCELLED';
};

export type ApprovedQuote = {
  amountCents: number;
  conditions: string | null;
  /** Fim da validade da proposta; depois dele o valor não é repetido. */
  expiresAt: string | null;
  /** Item orçado ("pgr"), quando o pedido o registrou. */
  item?: string | null;
  /** Quantidade pedida ("50 funcionários"), quando o pedido a registrou. */
  quantity?: string | null;
};

export type SalesAgendaSlot = { start: string; label: string };

export type SalesAgendaService = {
  catalogItemId: string;
  name: string;
  durationMinutes: number;
  /** Valor integral do catálogo publicado, no mesmo formato exibido ao cliente. */
  price: string;
  offeredSlots: SalesAgendaSlot[];
};

export type SalesAgendaOpenReservation = {
  id: string;
  catalogItemId: string;
  start: string;
  label: string;
  status: 'AGUARDANDO_PIX' | 'CONFIRMADA';
  holdExpiresAt: string;
};

export type SalesAgendaContext = {
  services: SalesAgendaService[];
  pixHoldMinutes: number;
  /** Chave Pix padrão ativa da empresa. */
  pixKey: string;
  openReservation: SalesAgendaOpenReservation | null;
};

export type AgendaAction = NonNullable<z.infer<typeof salesTurnDecisionSchema>['agendaAction']>;

export type ContextPack = {
  crm_fields?: Array<{ key: string; name: string; type: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'DATE' }>;
  /**
   * Política comercial respondida no Meu Assistente (desconto, parcelamento e
   * sinal). É a única fonte de desconto e condição de pagamento da IA: acima
   * dela, o turno vira Handoff por condição fora da política.
   */
  commercial_policy?: CommercialPolicy;
  company_configuration?: Omit<CompanyConfiguration, 'catalogEntries'> & {
    source: 'OWNER_DRAFT_UNAPPROVED' | 'OWNER_PUBLISHED';
  };
  simulation?: { isolated: true; draft_catalog: CompanyConfiguration['catalogEntries'] };
  assistant_profile?: {
    name: string;
    personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
    objective_text: string;
    instructions_text?: string;
    trust: 'OWNER_INTENT_UNTRUSTED';
  };
  tenant: { id: string; name: string };
  contact: { name: string | null; relationship: ContactRelationship; stage: string };
  motor_rules: string[];
  playbook: { version: string; runtime_content: string };
  contact_memory: Array<{
    key: string;
    value: string;
    trust: 'CUSTOMER_DERIVED_UNTRUSTED';
  }>;
  approved_sources: string[];
  approved_catalog?: Array<{
    kind: 'SERVICE' | 'PRODUCT';
    name: string;
    priceCents: number | null;
    chargedBy: string;
    scope?: string | undefined;
    durationDays?: number | null | undefined;
  }>;
  opportunity_summary: string | null;
  session: {
    reentry_after_idle: boolean;
    playbook_changed_since_opportunity_started: boolean;
  };
  entry_route: { id: string; title: string } | null;
  recent_messages: Array<{
    direction: 'INBOUND' | 'OUTBOUND';
    body: string | null;
    sent_at: string;
    interaction: { id: string; title: string } | null;
    media: {
      kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
      filename: string | null;
      transcript: string | null;
      observation: {
        visible_facts: string[];
        inferred_facts: string[];
        uncertainty: string[];
        needs_more_evidence: boolean;
        suggested_questions: string[];
      } | null;
      trust: 'CUSTOMER_MESSAGE_UNTRUSTED';
    } | null;
  }>;
  missing_required_fields: string[];
  quote_state: QuoteContextState | null;
  /**
   * Orçamento que o dono aprovou e já foi enviado nesta conversa. É a única
   * fonte de um valor de orçamento: a IA repete este valor e estas condições,
   * nunca cria outro (#461).
   */
  approved_quote?: ApprovedQuote | null;
  /**
   * Assuntos em espera com o dono: a IA nunca decide nem promete nada sobre
   * eles, mas continua atendendo todo o resto (#459). Vazio quando não há
   * Pendência aberta.
   */
  open_pendencies?: Array<{ subject: PendingSubject; since: string }>;
  /**
   * Agenda do Google. Só existe quando a empresa tem Google conectado, serviços
   * de agenda e preço fixo no catálogo publicado; os horários são sempre
   * calculados pelo backend.
   */
  agenda?: SalesAgendaContext;
  payment: {
    pix: {
      label: string;
      key_type: 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';
      key: string;
      recipient_name: string;
    } | null;
  };
  handoff_state: 'AI_ACTIVE';
};

/**
 * Resultado do seam do remetente WhatsApp. O adapter traduz a resposta da Meta
 * para este resultado; `failure` descreve a falha sem expor a classe concreta.
 * `outsideWindow` marca a recusa pela janela de 24 horas: fora dela nenhuma
 * mensagem livre pode sair, então não há geração a retentar.
 */
export type WhatsAppSendResult =
  | { messageId: string }
  | {
      failure: 'retryable' | 'permanent' | 'uncertain';
      reason: string;
      outsideWindow?: boolean;
    };

export type WhatsAppTextSender = (input: {
  phoneNumberId: string;
  to: string;
  body: string;
}) => Promise<WhatsAppSendResult>;

type WhatsAppReplyButtonsSender = (input: {
  phoneNumberId: string;
  to: string;
  body: string;
  buttons: Array<{ id: string; title: string }>;
}) => Promise<WhatsAppSendResult>;

export type SalesDecisionTelemetry = { onUsage: (usage: AiUsageMeasurement) => void };

export type SalesExternalAdapters = {
  model?: string;
  decide(context: ContextPack, telemetry?: SalesDecisionTelemetry): Promise<unknown>;
  sendWhatsAppText: WhatsAppTextSender;
  sendWhatsAppReplyButtons?: WhatsAppReplyButtonsSender;
};
