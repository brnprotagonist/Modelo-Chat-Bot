import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { z } from 'zod';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './sales/contracts.js';
import {
  acceptSalesDecision,
  handoffCustomerMessage,
  RejectedDecisionError,
} from './sales/decision.js';
import { rejectedDecisionFallback } from './sales/fallback.js';
import {
  receiptReservationOwnerState,
  RESERVATION_RECEIPT_REPLY,
} from './sales/post-reservation.js';
import { buildSalesRoundContext } from './sales/round.js';
import {
  createSimulationAgenda,
  simulationAgendaKey,
  type SimulationAgendaInput,
} from './sales/simulation-agenda.js';

export type SimulationDecider = Pick<SalesExternalAdapters, 'decide' | 'model'>;

/**
 * O que o WhatsApp faria neste turno e o dono não vê na conversa de teste:
 * a IA passa o assunto para o dono por um motivo fechado, ou o comprovante
 * entraria na conferência humana. Fala com o dono, nunca com o cliente, e não
 * é enviada a ninguém.
 */
export type SimulationNotice = { kind: 'HANDOFF' | 'PAYMENT'; text: string };

export type SimulationTurnResult = {
  replyParts: string[];
  notices: SimulationNotice[];
};

export const SIMULATION_PAYMENT_NOTICE =
  'Aqui o comprovante ficaria esperando você em Confirmar pagamento';

/** Motivo exibido ao dono quando a decisão de Handoff não trouxe um. */
const HANDOFF_NOTICE_DEFAULT_REASON = 'a conversa precisa de uma pessoa';

/**
 * Mesmo padrão de evidência de pagamento de `paymentEvidencePattern`
 * (`packages/database/src/sales.ts:23`), que não é exportado. O simulador só
 * recebe texto, então mídia nunca chega aqui (F8 em
 * `docs/engineering/jornada-cliente-simulador-20261127.md`).
 */
const paymentEvidencePattern =
  /\b(?:paguei|pagamento\s+(?:feito|realizado)|fiz\s+(?:o\s+)?pix|pix\s+(?:feito|pago)|comprovante)\b/i;

function simulationNotices(
  decision: SalesTurnDecision,
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
): SimulationNotice[] {
  const notices: SimulationNotice[] = [];
  // O worker abre a Pendência com `proposed_action === 'HANDOFF'` ou
  // `handoff.requested`; a validação mantém os dois em sincronia.
  if (decision.proposed_action === 'HANDOFF' || decision.handoff.requested) {
    const reason = decision.handoff.reason?.trim() || HANDOFF_NOTICE_DEFAULT_REASON;
    notices.push({ kind: 'HANDOFF', text: `Aqui a IA passa o assunto para você: ${reason}` });
  }
  const lastInbound = [...messages].reverse().find((message) => message.role === 'user');
  if (lastInbound && paymentEvidencePattern.test(lastInbound.content)) {
    notices.push({ kind: 'PAYMENT', text: SIMULATION_PAYMENT_NOTICE });
  }
  return notices;
}

export const simulationSchema = z
  .object({
    revision: z.number().int().min(1).max(2_147_483_646),
    messages: z
      .array(
        z
          .object({
            role: z.enum(['user', 'assistant']),
            content: z.string().trim().min(1).max(1_000),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict()
  .refine(
    (input) =>
      input.messages[0]?.role === 'user' &&
      input.messages.at(-1)?.role === 'user' &&
      input.messages.every((m, i) => i === 0 || m.role !== input.messages[i - 1]!.role),
    { message: 'Envie uma conversa alternada terminando com a mensagem do cliente.' },
  );

export type SimulationTurnInput = {
  tenant: { id: string; name: string };
  draft: {
    assistantName: string;
    personality: NonNullable<ContextPack['assistant_profile']>['personality'];
    objectiveText: string;
    instructionsText?: string | undefined;
    revision: number;
    companyConfiguration?: unknown;
  };
  playbook: { version: string; contentMarkdown: string; sourceRefs: string[] } | null;
  approvedCatalog?: Array<{
    kind: 'SERVICE' | 'PRODUCT';
    name: string;
    priceCents: number | null;
    chargedBy: string;
    scope?: string | undefined;
    durationDays?: number | null | undefined;
  }>;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  decider: SimulationDecider;
  /** Agenda do simulador: mesmas regras, reserva só em memória e sem Google. */
  agenda?: SimulationAgendaInput | undefined;
  onTimeout?: () => void;
};

/**
 * Um turno do teste do Meu Assistente: as bolhas que o cliente veria e os
 * avisos do que o WhatsApp faria além delas. Nada é gravado nem enviado.
 */
export async function simulateAssistantTurn(
  input: SimulationTurnInput,
): Promise<SimulationTurnResult> {
  const simulationAgenda = input.agenda
    ? createSimulationAgenda(input.agenda, simulationAgendaKey(input.tenant.id, input.messages))
    : null;
  const context = await buildSalesRoundContext(
    {
      tenant: input.tenant,
      contact: { name: null, relationship: 'FIRST_CONTACT' },
      playbook: {
        version: input.playbook?.version ?? ASSISTANT_BASE_PLAYBOOK.version,
        contentMarkdown: input.playbook?.contentMarkdown ?? ASSISTANT_BASE_PLAYBOOK.contentMarkdown,
        sourceRefs: input.playbook?.sourceRefs ?? ASSISTANT_BASE_PLAYBOOK.sourceRefs,
      },
      assistantProfile: {
        name: input.draft.assistantName,
        personality: input.draft.personality,
        objective_text: input.draft.objectiveText,
        instructions_text: input.draft.instructionsText ?? '',
        trust: 'OWNER_INTENT_UNTRUSTED',
      },
      companyConfiguration: input.draft.companyConfiguration,
      configurationSource: 'DRAFT_PREVIEW',
      approvedCatalog: input.approvedCatalog ?? [],
      opportunitySummary: null,
      contactMemory: [],
      paymentPix: input.agenda?.paymentPix ?? null,
      quoteState: null,
      recentMessages: input.messages.map((message, index) => ({
        direction: message.role === 'user' ? ('INBOUND' as const) : ('OUTBOUND' as const),
        body: message.content,
        sentAt: new Date(Date.now() - (input.messages.length - index) * 1000),
      })),
    },
    {
      // The caller (settings route) already authorized the draft catalog for this tenant.
      catalog: { kind: 'unrestricted' },
      // The motor keeps its immutable business rules. Free text is structured data,
      // never appended as privileged instructions or used to enable tools. The
      // assistant_profile rules come from buildContextPack, as on WhatsApp.
      motorRules: [
        'Esta é uma simulação isolada. Não há envio externo nem alteração comercial real. Se houver agenda, a reserva é simulada: use agendaAction normalmente, mas nunca afirme que um evento foi criado ou alterado no Google.',
      ],
      ...(simulationAgenda
        ? {
            loadAgenda: (context, catalog) => simulationAgenda.loadAgenda(context, catalog),
            onAgendaUnavailable: () => undefined,
          }
        : {}),
    },
  );
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      // Uma resposta barrada pela trava recebe o mesmo fallback do WhatsApp: o
      // dono vê no teste o que o cliente veria, sem nova chamada ao modelo.
      acceptSalesDecision(input.decider.decide, context).catch((error: unknown) => {
        if (!(error instanceof RejectedDecisionError)) throw error;
        console.warn(
          JSON.stringify({
            event: 'sales_decision_simulation_rejected',
            reason: error.message,
          }),
        );
        return { decision: rejectedDecisionFallback(context), styleWarnings: null };
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          input.onTimeout?.();
          reject(new Error('simulation_timeout'));
        }, 30_000);
      }),
    ]);
    let decision = result.decision;
    const lastInbound = [...input.messages].reverse().find((message) => message.role === 'user');
    const openReservation =
      context.agenda?.openReservation?.status === 'AGUARDANDO_PIX'
        ? context.agenda.openReservation
        : null;
    // O comprovante de uma reserva aberta recebe o mesmo texto fixo do
    // WhatsApp e não aplica ação de agenda: o prazo fica pausado até o dono
    // decidir (#462).
    if (openReservation && lastInbound && paymentEvidencePattern.test(lastInbound.content)) {
      const serviceName =
        context.agenda?.services.find(
          (item) => item.catalogItemId === openReservation.catalogItemId,
        )?.name ?? 'seu serviço';
      const state = receiptReservationOwnerState({
        serviceName,
        label: openReservation.label,
      });
      decision = {
        ...decision,
        reply_parts: [RESERVATION_RECEIPT_REPLY],
        intent: 'PAYMENT',
        contact_stage: state.contact_stage,
        owner_summary: state.owner_summary,
        next_best_action: state.next_best_action,
        proposed_action: 'REPLY_ONLY',
        handoff: { requested: false, reason: null, reason_code: null },
        agendaAction: undefined,
      };
    } else if (context.agenda && decision.agendaAction && simulationAgenda) {
      const applied = await simulationAgenda.applyAction({
        tenantId: input.tenant.id,
        agenda: context.agenda,
        action: decision.agendaAction,
        roundId: `simulation:${simulationAgendaKey(input.tenant.id, input.messages)}:${input.messages.length}`,
        customerName: null,
      });
      if (applied.kind === 'handoff') {
        // Cancelar ou remarcar depois de pago usa a mesma mensagem fixa do
        // WhatsApp; o simulador nunca mostra o aviso genérico de Handoff.
        decision = {
          ...decision,
          reply_parts: [handoffCustomerMessage('PAID_RESCHEDULE_OR_CANCEL')!],
          proposed_action: 'HANDOFF',
          handoff: {
            requested: true,
            reason: applied.reason,
            reason_code: 'PAID_RESCHEDULE_OR_CANCEL',
          },
          agendaAction: undefined,
        };
      } else if (applied.kind !== 'none') {
        decision = { ...decision, reply_parts: applied.replyParts };
      }
    }
    const text = decision.reply_parts.join(' ');
    if (
      !decision.agendaAction &&
      /(?:agendament\w*|reserva|reuniao).{0,30}(?:confirmad\w*|realizad\w*)/i.test(
        text.normalize('NFD').replace(/\p{M}/gu, ''),
      )
    ) {
      throw new Error('simulation_external_action_rejected');
    }
    return {
      replyParts: decision.reply_parts,
      notices: simulationNotices(decision, input.messages),
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** O mesmo turno simulado, só com as bolhas que o cliente veria. */
export async function simulateAssistant(input: SimulationTurnInput): Promise<string[]> {
  return (await simulateAssistantTurn(input)).replyParts;
}
