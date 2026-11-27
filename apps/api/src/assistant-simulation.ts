import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { z } from 'zod';
import type { ContextPack, SalesExternalAdapters } from './sales/contracts.js';
import { acceptSalesDecision, RejectedDecisionError } from './sales/decision.js';
import { rejectedDecisionFallback } from './sales/fallback.js';
import { buildSalesRoundContext } from './sales/round.js';
import {
  createSimulationAgenda,
  simulationAgendaKey,
  type SimulationAgendaInput,
} from './sales/simulation-agenda.js';

export type SimulationDecider = Pick<SalesExternalAdapters, 'decide' | 'model'>;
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

export async function simulateAssistant(input: {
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
    unit: 'UNSPECIFIED' | 'SESSION' | 'UNIT' | 'COURSE';
    scope?: string | undefined;
    durationDays?: number | null | undefined;
  }>;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  decider: SimulationDecider;
  /** Agenda do simulador: mesmas regras, reserva só em memória e sem Google. */
  agenda?: SimulationAgendaInput | undefined;
  onTimeout?: () => void;
}): Promise<string[]> {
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
            loadAgenda: (context) => simulationAgenda.loadAgenda(context),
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
    if (context.agenda && decision.agendaAction && simulationAgenda) {
      const applied = await simulationAgenda.applyAction({
        tenantId: input.tenant.id,
        agenda: context.agenda,
        action: decision.agendaAction,
        roundId: `simulation:${simulationAgendaKey(input.tenant.id, input.messages)}:${input.messages.length}`,
        customerName: null,
      });
      if (applied.kind === 'handoff') {
        decision = {
          ...decision,
          reply_parts: ['Avisei a equipe, alguém vai te responder por aqui.'],
          proposed_action: 'HANDOFF',
          handoff: { requested: true, reason: applied.reason },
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
    return decision.reply_parts;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
