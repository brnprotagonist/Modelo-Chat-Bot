import { agendaTimeFallbackDecision, offeredLabels } from './agenda.js';
import { AI_CONTACT_STAGES, type ContextPack, type SalesTurnDecision } from './contracts.js';
import {
  customerRecentlyRequestedPix,
  HANDOFF_CUSTOMER_NOTICE,
  validateSalesDecision,
} from './decision.js';

const unitLabels = {
  COURSE: ' por curso completo',
  SESSION: ' por sessão',
  UNIT: ' por unidade',
  UNSPECIFIED: '',
} as const;

const priceRequestPattern =
  /\b(?:quanto|preco|precos|valor|valores|orcamento|custa|custam|custo)\b/;

/**
 * Assunto que pede uma pessoa: condição de pagamento, desconto, prazo, data,
 * entrega, modalidade ou quantidade. Basta aparecer em uma das 3 últimas
 * mensagens do cliente para o fallback não responder só o preço.
 */
const humanPricingPattern =
  /\b(?:descontos?|parcel\w*|negoci\w*|barat\w*|abaix\w*|em conta|vista|vezes|cartao|credito|debito|boleto|pix|prazo|tempo|demora|quando|data|hoje|amanha|semana|mes|sabado|domingo|segunda|terca|quarta|quinta|sexta|horario|agenda\w*|frete|entrega|online|presencial|remoto|distancia|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|cem|cento|mil|condic\w*|pagament\w*|pag(?:ar|ando|o|a)|promo\w*|cupo\w*|juros|entrada|mensal\w*|por mes|assinatur\w*|sinal|adiantad\w*|reembols\w*|garantia|contrato|\d+)\b|%/;

/** Palavras de um pedido de preço sem assunto próprio, como "e aí, quanto custa?". */
const bareQuestionWord =
  /^(?:e|ai|oi|ola|entao|me|diz|fala|passa|qual|quais|o|a|os|as|um|uma|eh|e|fica|sai|seria|ficaria|quanto|custa|custam|custo|preco|precos|valor|valores|orcamento|isso|ele|dele|desse|nesse|so|mesmo|mais|ou|menos|por|favor|pf|pfv|gostaria|queria|quero|saber|ter|ideia|de|do|da|pode|poderia|informar|vc|voce|vcs|voces|tudo|bem|bom|boa|dia|tarde|noite)$/;

const scheduleRequestPattern = /\b(?:horarios?|agenda\w*|marca\w*|reserva\w*|vagas?|disponi\w*)\b/;

function normalize(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .trim();
}

/**
 * O preço publicado que o fallback pode repetir quando a resposta da IA foi
 * bloqueada. Vale só quando todas as condições abaixo valem:
 *
 * - nenhum orçamento do painel está em jogo;
 * - a última mensagem pede preço;
 * - nenhuma das 3 últimas mensagens traz condição, prazo, data ou quantidade;
 * - a última mensagem cita um único item do catálogo, ou não tem assunto
 *   próprio ("quanto custa?") e as mensagens anteriores citam um único item;
 * - esse item tem preço publicado.
 *
 * Em qualquer dúvida, o Handoff continua.
 */
export function catalogPriceForRequest(
  context: ContextPack,
): { name: string; price: string; unit: string } | null {
  if (context.quote_state && context.quote_state.status !== 'CANCELLED') return null;
  const inbound = [...context.recent_messages]
    .reverse()
    .filter((message) => message.direction === 'INBOUND')
    .slice(0, 3)
    .map((message) => normalize(message.body ?? ''));
  const lastInbound = inbound[0] ?? '';
  if (!priceRequestPattern.test(lastInbound)) return null;
  if (inbound.some((text) => humanPricingPattern.test(text))) return null;

  const catalog = [
    ...(context.approved_catalog ?? []),
    ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
  ];
  const namedIn = (text: string) =>
    catalog.filter((item) => ` ${text} `.includes(` ${normalize(item.name)} `));
  const namedNow = namedIn(lastInbound);
  let item = namedNow.length === 1 ? namedNow[0] : null;
  if (namedNow.length === 0) {
    const bare = lastInbound.split(' ').every((word) => bareQuestionWord.test(word));
    const namedBefore = namedIn(inbound.slice(1).join(' '));
    if (bare && namedBefore.length === 1) item = namedBefore[0];
  }
  if (!item || item.priceCents === null) return null;
  return {
    name: item.name,
    price: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
      item.priceCents / 100,
    ),
    unit: unitLabels[item.unit],
  };
}

/** Novo, Comprou e Sem interesse voltam a Em atendimento; as outras Etapas ficam. */
function priceFallbackStage(stage: string): (typeof AI_CONTACT_STAGES)[number] {
  const kept = AI_CONTACT_STAGES.find((candidate) => candidate === stage);
  return kept && kept !== 'Novo' && kept !== 'Sem interesse' ? kept : 'Em atendimento';
}

/**
 * Resposta determinística quando a decisão da IA foi rejeitada: dados Pix
 * aprovados, o preço publicado pedido ou o aviso de Handoff. Nunca chama o
 * modelo de novo (PM-20261110-970251c2). O simulador usa a mesma função para
 * mostrar ao dono o que o WhatsApp vai responder.
 */
export function rejectedDecisionFallback(context: ContextPack): SalesTurnDecision {
  const source = `playbook:${context.playbook.version}`;

  if (customerRecentlyRequestedPix(context) && context.payment.pix) {
    return validateSalesDecision(
      {
        reply_parts: [
          `Claro! A chave Pix é ${context.payment.pix.key}, em nome de ${context.payment.pix.recipient_name}. Quando fizer o sinal, me manda o comprovante por aqui`,
        ],
        intent: 'PAYMENT',
        commercial_stage: 'CLOSING',
        temperature: 'QUENTE',
        signals: ['cliente pediu os dados de pagamento'],
        classification_reason: 'Fallback determinístico com dados Pix aprovados do tenant.',
        objection: null,
        facts_learned: [],
        media_observations: [],
        knowledge_sources_used: [source],
        knowledge_status: 'SUFFICIENT',
        missing_required_fields: [],
        next_best_action: 'Aguardar pagamento ou comprovante para verificação humana.',
        proposed_action: 'REPLY_ONLY',
        handoff: { requested: false, reason: null },
        memory_updates: [],
        opportunity_updates: [],
      },
      context,
    );
  }

  // Um pedido de horário com agenda no Context Pack recebe os horários que o
  // backend calculou, no mesmo texto determinístico do guard de horário.
  const lastInbound = normalize(
    [...context.recent_messages].reverse().find((message) => message.direction === 'INBOUND')
      ?.body ?? '',
  );
  if (
    context.agenda &&
    offeredLabels(context.agenda).length > 0 &&
    scheduleRequestPattern.test(lastInbound)
  ) {
    return {
      ...agendaTimeFallbackDecision(context),
      signals: ['cliente pediu um horário da agenda'],
    };
  }

  const quoted = catalogPriceForRequest(context);
  if (quoted) {
    // O simulador isolado cita o catálogo do rascunho; o WhatsApp cita o aprovado.
    const catalogSource = context.approved_sources.includes('catalog:owner-draft-preview')
      ? 'catalog:owner-draft-preview'
      : 'catalog:owner-approved';
    try {
      // Sem segunda inferência: o backend repete o valor publicado no formato validado.
      return validateSalesDecision(
        {
          reply_parts: [`${quoted.name} custa ${quoted.price}${quoted.unit}. Quer seguir?`],
          intent: 'PRICE',
          // Preço publicado não depende de pessoa: a conversa segue com a IA, e a
          // Etapa atual fica, para um reprocessamento nunca rebaixar o contato.
          commercial_stage: 'Em atendimento',
          contact_stage: priceFallbackStage(context.contact.stage),
          temperature: 'MORNO',
          signals: ['cliente pediu o preço de um item do catálogo publicado'],
          classification_reason: 'Fallback determinístico com o preço do catálogo publicado.',
          objection: null,
          facts_learned: [],
          media_observations: [],
          knowledge_sources_used: [catalogSource],
          knowledge_status: 'SUFFICIENT',
          missing_required_fields: [],
          next_best_action: 'Aguardar a resposta do cliente ao preço publicado.',
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: false, reason: null },
          memory_updates: [],
          opportunity_updates: [],
        },
        context,
      );
    } catch {
      // Se nem o preço publicado passar na validação, a equipe assume.
    }
  }

  return validateSalesDecision(
    {
      reply_parts: [HANDOFF_CUSTOMER_NOTICE],
      intent: 'HUMAN_REVIEW',
      commercial_stage: 'HANDOFF',
      temperature: 'MORNO',
      signals: ['resposta automática bloqueada por regra comercial'],
      classification_reason: 'Fallback determinístico após rejeição de guardrail.',
      objection: null,
      facts_learned: [],
      media_observations: [],
      knowledge_sources_used: [source],
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
      next_best_action: 'Responsável humano deve continuar a conversa.',
      proposed_action: 'HANDOFF',
      handoff: { requested: true, reason: 'Resposta automática bloqueada por regra comercial.' },
      memory_updates: [],
      opportunity_updates: [],
    },
    context,
  );
}
