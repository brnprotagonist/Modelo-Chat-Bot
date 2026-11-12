import { z } from 'zod';
import type { WhatsAppSendResult } from './contracts.js';

const META_SEND_TIMEOUT_MS = 15_000;

const metaResponseSchema = z.object({
  messages: z.array(z.object({ id: z.string().min(1) })).min(1),
});

export class MetaSendError extends Error {
  constructor(
    message: string,
    readonly outcome: 'retryable' | 'permanent' | 'uncertain',
  ) {
    super(message);
  }
}

type MetaMessageSender = (
  phoneNumberId: string,
  payload: Record<string, unknown>,
) => Promise<{ messageId: string }>;

function createMetaMessageSender(input: {
  accessToken: string;
  graphApiVersion: string;
}): MetaMessageSender {
  return async (phoneNumberId, payload) => {
    let response: Response;
    try {
      response = await fetch(
        `https://graph.facebook.com/${input.graphApiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${input.accessToken}`,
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
      throw new MetaSendError(
        `Meta rejected message with HTTP ${response.status}`,
        retryable ? 'retryable' : 'permanent',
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

function createMetaResultSender(input: { accessToken: string; graphApiVersion: string }) {
  const send = createMetaMessageSender(input);
  return async (
    phoneNumberId: string,
    payload: Record<string, unknown>,
  ): Promise<WhatsAppSendResult> => {
    try {
      return await send(phoneNumberId, payload);
    } catch (error) {
      if (error instanceof MetaSendError) {
        return { failure: error.outcome, reason: error.message };
      }
      return {
        failure: 'uncertain',
        reason: error instanceof Error ? error.message : 'Meta send outcome is uncertain',
      };
    }
  };
}

export function createMetaWhatsAppSender(input: { accessToken: string; graphApiVersion: string }) {
  const send = createMetaResultSender(input);
  return ({ phoneNumberId, to, body }: { phoneNumberId: string; to: string; body: string }) =>
    send(phoneNumberId, {
      to,
      type: 'text',
      text: { body, preview_url: /https?:\/\/\S+/i.test(body) },
    });
}

export function createMetaWhatsAppReplyButtonsSender(input: {
  accessToken: string;
  graphApiVersion: string;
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

export function createMetaWhatsAppTemplateSender(input: {
  accessToken: string;
  graphApiVersion: string;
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
