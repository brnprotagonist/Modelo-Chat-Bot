import { z } from 'zod';
import type { WhatsAppSendResult } from './contracts.js';
import {
  META_GRAPH_BASE_URL,
  type WhatsAppTransport,
  type WhatsAppTransportLookup,
} from '../whatsapp/transport.js';

const META_SEND_TIMEOUT_MS = 15_000;

/**
 * Motivo único quando a Meta recusa por estar fora da janela de 24 horas do
 * atendimento (código 131047, "re-engagement message"). Fora dela só template
 * aprovado pode sair, e reativação outbound está fora do MVP (AGENTS.md).
 */
export const WHATSAPP_WINDOW_CLOSED_REASON = 'Fora da janela de 24 horas do WhatsApp';

/**
 * Marcas da recusa por janela fechada no corpo de erro da Meta, que o proxy da
 * Kapso repassa: o código `131047`, a mensagem "Re-engagement message" ou o
 * detalhe "more than 24 hours have passed".
 */
const OUTSIDE_WINDOW_PATTERN =
  /\b131047\b|re-?engagement|more than 24 hours|outside (?:the )?(?:24[ -]?hour|service) window|fora da janela de 24 horas/i;

const metaResponseSchema = z.object({
  messages: z.array(z.object({ id: z.string().min(1) })).min(1),
});

export class MetaSendError extends Error {
  constructor(
    message: string,
    readonly outcome: 'retryable' | 'permanent' | 'uncertain',
    /** A recusa é a janela de 24 horas: nada mais a reenviar e nada a decidir. */
    readonly outsideWindow = false,
  ) {
    super(message);
  }
}

/** Corpo do erro da Meta, sem deixar uma leitura quebrada virar outro erro. */
async function readErrorBody(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 2_000);
  } catch {
    return '';
  }
}

/**
 * Só o 422 com a marca no corpo é a janela fechada. Outros 422 continuam o
 * caminho de hoje: descarte da geração e bloqueio para o dono decidir.
 */
function isOutsideWindowRejection(status: number, body: string): boolean {
  return status === 422 && OUTSIDE_WINDOW_PATTERN.test(body);
}

type MetaMessageSender = (
  phoneNumberId: string,
  payload: Record<string, unknown>,
) => Promise<{ messageId: string }>;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function createMetaMessageSender(input: {
  resolveTransport: WhatsAppTransportLookup;
  fetch?: FetchLike;
}): MetaMessageSender {
  return async (phoneNumberId, payload) => {
    let transport: WhatsAppTransport;
    try {
      transport = await input.resolveTransport(phoneNumberId);
    } catch {
      throw new MetaSendError('WhatsApp channel could not be resolved', 'retryable');
    }

    let response: Response;
    try {
      response = await (input.fetch ?? fetch)(
        `${transport.baseUrl}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            ...transport.headers,
            'content-type': 'application/json',
          },
          signal: AbortSignal.timeout(META_SEND_TIMEOUT_MS),
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            ...payload,
          }),
        },
      );
    } catch (error) {
      throw new MetaSendError(
        `Meta send outcome is uncertain: ${error instanceof Error ? error.message : 'network error'}`,
        'uncertain',
      );
    }

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      const outsideWindow =
        !retryable && isOutsideWindowRejection(response.status, await readErrorBody(response));
      throw new MetaSendError(
        outsideWindow
          ? WHATSAPP_WINDOW_CLOSED_REASON
          : `Meta rejected message with HTTP ${response.status}`,
        retryable ? 'retryable' : 'permanent',
        outsideWindow,
      );
    }

    const parsed = metaResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new MetaSendError(
        'Meta accepted request but returned an unexpected response',
        'uncertain',
      );
    }
    return { messageId: parsed.data.messages[0]!.id };
  };
}

function createMetaResultSender(input: {
  resolveTransport: WhatsAppTransportLookup;
  fetch?: FetchLike;
}) {
  const send = createMetaMessageSender(input);
  return async (
    phoneNumberId: string,
    payload: Record<string, unknown>,
  ): Promise<WhatsAppSendResult> => {
    try {
      return await send(phoneNumberId, payload);
    } catch (error) {
      if (error instanceof MetaSendError) {
        return {
          failure: error.outcome,
          reason: error.message,
          ...(error.outsideWindow ? { outsideWindow: true } : {}),
        };
      }
      return {
        failure: 'uncertain',
        reason: error instanceof Error ? error.message : 'Meta send outcome is uncertain',
      };
    }
  };
}

function constantTransport(input: {
  accessToken: string;
  graphApiVersion: string;
}): WhatsAppTransportLookup {
  return async () => ({
    provider: 'meta',
    baseUrl: `${META_GRAPH_BASE_URL}/${input.graphApiVersion}`,
    headers: { authorization: `Bearer ${input.accessToken}` },
  });
}

export function createWhatsAppTextSender(input: {
  resolveTransport: WhatsAppTransportLookup;
  fetch?: FetchLike;
}) {
  const send = createMetaResultSender(input);
  return ({ phoneNumberId, to, body }: { phoneNumberId: string; to: string; body: string }) =>
    send(phoneNumberId, {
      to,
      type: 'text',
      text: { body, preview_url: /https?:\/\/\S+/i.test(body) },
    });
}

export function createWhatsAppReplyButtonsSender(input: {
  resolveTransport: WhatsAppTransportLookup;
  fetch?: FetchLike;
}) {
  const send = createMetaResultSender(input);
  return ({
    phoneNumberId,
    to,
    body,
    buttons,
  }: {
    phoneNumberId: string;
    to: string;
    body: string;
    buttons: Array<{ id: string; title: string }>;
  }) =>
    send(phoneNumberId, {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        action: {
          buttons: buttons.map((button) => ({
            type: 'reply',
            reply: { id: button.id, title: button.title },
          })),
        },
      },
    });
}

export function createWhatsAppTemplateSender(input: {
  resolveTransport: WhatsAppTransportLookup;
  fetch?: FetchLike;
}) {
  const send = createMetaMessageSender(input);
  return ({
    phoneNumberId,
    to,
    templateName,
    languageCode,
  }: {
    phoneNumberId: string;
    to: string;
    templateName: string;
    languageCode: string;
  }) =>
    send(phoneNumberId, {
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
      },
    });
}

export function createMetaWhatsAppSender(input: {
  accessToken: string;
  graphApiVersion: string;
  fetch?: FetchLike;
}) {
  return createWhatsAppTextSender({
    resolveTransport: constantTransport(input),
    ...(input.fetch ? { fetch: input.fetch } : {}),
  });
}

export function createMetaWhatsAppReplyButtonsSender(input: {
  accessToken: string;
  graphApiVersion: string;
  fetch?: FetchLike;
}) {
  return createWhatsAppReplyButtonsSender({
    resolveTransport: constantTransport(input),
    ...(input.fetch ? { fetch: input.fetch } : {}),
  });
}

export function createMetaWhatsAppTemplateSender(input: {
  accessToken: string;
  graphApiVersion: string;
  fetch?: FetchLike;
}) {
  return createWhatsAppTemplateSender({
    resolveTransport: constantTransport(input),
    ...(input.fetch ? { fetch: input.fetch } : {}),
  });
}
