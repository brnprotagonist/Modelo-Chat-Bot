import { z } from 'zod';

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

export function createMetaWhatsAppSender(input: { accessToken: string; graphApiVersion: string }) {
  return async ({
    phoneNumberId,
    to,
    body,
  }: {
    phoneNumberId: string;
    to: string;
    body: string;
  }) => {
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
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            type: 'text',
            text: { body, preview_url: false },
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
