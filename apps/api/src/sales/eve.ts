import { Client } from 'eve/client';
import type { ContextPack } from './contracts.js';
import { salesDecisionSchemaForContext } from './openai.js';

type EveMessageResult = {
  status: 'waiting' | 'completed' | 'failed';
  data?: unknown;
};

type EveClientLike = {
  sessions: {
    create(input: unknown): Promise<{
      session: { reset(input: { reason: string }): Promise<unknown> };
      response: { result(): Promise<EveMessageResult> };
    }>;
  };
};

function currentCustomerMessage(context: ContextPack): string {
  let lastOutbound = -1;
  for (let index = context.recent_messages.length - 1; index >= 0; index -= 1) {
    if (context.recent_messages[index]?.direction === 'OUTBOUND') {
      lastOutbound = index;
      break;
    }
  }
  const parts = context.recent_messages
    .slice(lastOutbound + 1)
    .filter((message) => message.direction === 'INBOUND')
    .flatMap((message) => [
      message.body?.trim() ?? '',
      message.media?.transcript?.trim() ?? '',
      ...(message.media?.observation?.visible_facts ?? []),
    ])
    .filter(Boolean);
  return (
    parts.join('\n') || 'O cliente enviou uma mídia sem texto. Use o Context Pack desta rodada.'
  );
}

export function createEveSalesDecider(input: {
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  client?: EveClientLike;
}) {
  const client: EveClientLike =
    input.client ??
    (new Client({
      host: input.host,
      auth: {
        basic: {
          username: input.username,
          password: input.password,
        },
      },
      redirect: 'error',
    }) as EveClientLike);

  return async (context: ContextPack): Promise<unknown> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 45_000);
    let session: { reset(input: { reason: string }): Promise<unknown> } | null = null;

    try {
      const created = await client.sessions.create({
        message: currentCustomerMessage(context),
        clientContext: context,
        outputSchema: salesDecisionSchemaForContext(context),
        signal: controller.signal,
      });
      session = created.session;
      const result = await created.response.result();
      if (result.status === 'failed' || result.data === undefined) {
        throw new Error('Eve sales turn failed without a structured decision');
      }
      return result.data;
    } finally {
      clearTimeout(timeout);
      if (session) {
        await session.reset({ reason: 'Pulso turn completed' }).catch(() => undefined);
      }
    }
  };
}
