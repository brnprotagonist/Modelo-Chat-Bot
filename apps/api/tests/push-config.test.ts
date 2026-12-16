import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { createWebPushAdapter, WEB_PUSH_TIMEOUT_MS } from '../src/notifications/push.js';
import {
  AI_PROVIDER_BUDGET_NOTICE,
  pushPayloadFor,
  pushSubjectFor,
} from '../src/notifications/worker.js';
import { parseWebPushConfig } from '../src/push-config.js';

const vapid = generateVAPIDKeys();
const config = {
  publicKey: vapid.publicKey,
  privateKey: vapid.privateKey,
  subject: 'mailto:teste@example.test',
};

const subscription = { id: 'sub-1', endpoint: 'https://push.test/1', p256dh: 'p', auth: 'a' };
const payload = { title: '🔔 Talita aguarda um orçamento', url: '/?conversa=abc', tag: 'pend-1' };

describe('web push configuration', () => {
  it('desliga sem as três variáveis e lista o que falta', () => {
    const result = parseWebPushConfig({});
    expect(result).toEqual({
      status: 'disabled',
      missing: ['WEB_PUSH_VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY', 'WEB_PUSH_SUBJECT'],
    });
  });

  it('liga com as três variáveis trimadas', () => {
    expect(
      parseWebPushConfig({
        WEB_PUSH_VAPID_PUBLIC_KEY: ' public ',
        WEB_PUSH_VAPID_PRIVATE_KEY: ' private ',
        WEB_PUSH_SUBJECT: ' mailto:teste@example.test ',
      }),
    ).toEqual({
      status: 'enabled',
      config: {
        publicKey: 'public',
        privateKey: 'private',
        subject: 'mailto:teste@example.test',
      },
    });
  });

  it('envia o payload como JSON e traduz 410/404 em inscrição expirada', async () => {
    const calls: Array<{ subscription: unknown; body: string; options: unknown }> = [];
    const adapter = createWebPushAdapter(config, {
      sendNotification: async (target, body, options) => {
        calls.push({ subscription: target, body: String(body), options });
        return { statusCode: 201, body: '', headers: {} };
      },
    });
    await expect(adapter.send({ subscription, payload })).resolves.toBe('sent');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.subscription).toEqual({
      endpoint: 'https://push.test/1',
      keys: { p256dh: 'p', auth: 'a' },
    });
    expect(JSON.parse(calls[0]!.body)).toEqual(payload);
    expect(calls[0]!.options).toMatchObject({ timeout: WEB_PUSH_TIMEOUT_MS });

    for (const statusCode of [404, 410]) {
      const expired = createWebPushAdapter(config, {
        sendNotification: async () => {
          throw Object.assign(new Error('gone'), { statusCode });
        },
      });
      await expect(expired.send({ subscription, payload })).resolves.toBe('expired');
    }

    const failing = createWebPushAdapter(config, {
      sendNotification: async () => {
        throw Object.assign(new Error('boom'), { statusCode: 500 });
      },
    });
    await expect(failing.send({ subscription, payload })).rejects.toThrow('boom');
  });
});

describe('push payload', () => {
  it('deriva o assunto do tipo da Pendência e usa o id como tag', () => {
    expect(pushSubjectFor('QUOTE_REQUEST', null)).toBe('um orçamento');
    expect(pushSubjectFor('PAYMENT_VERIFICATION', null)).toBe('um comprovante');
    expect(pushSubjectFor('HUMAN_REQUEST', null)).toBe('um atendimento');
    expect(pushSubjectFor('UNANSWERED_QUESTION', null)).toBe('uma resposta');
    expect(pushSubjectFor('CRITICAL_BLOCK', 'KNOWLEDGE_GAP')).toBe('uma resposta');
    expect(pushSubjectFor('CRITICAL_BLOCK', 'SALES_DECISION_REJECTED')).toBe('uma condição');
    expect(pushSubjectFor('CRITICAL_BLOCK', 'AI_PROVIDER_BUDGET')).toBe('uma IA sem crédito');

    expect(
      pushPayloadFor({
        tenantId: 'tenant-1',
        pendencyId: 'pendency-budget',
        kind: 'CRITICAL_BLOCK',
        conversationId: 'conversation-9',
        contactName: 'Talita',
        reasonCode: 'AI_PROVIDER_BUDGET',
        sequence: 0,
        recipients: [],
      }),
    ).toEqual({
      title: `🔔 ${AI_PROVIDER_BUDGET_NOTICE}`,
      url: '/?conversa=conversation-9',
      tag: 'pendency-budget',
    });
    expect(AI_PROVIDER_BUDGET_NOTICE).toBe(
      'A IA está sem crédito no provedor e parou de responder. Responda os clientes pelo WhatsApp até o crédito voltar.',
    );

    expect(
      pushPayloadFor({
        tenantId: 'tenant-1',
        pendencyId: 'pendency-1',
        kind: 'QUOTE_REQUEST',
        conversationId: 'conversation-1',
        contactName: 'Talita',
        reasonCode: null,
        sequence: 0,
        recipients: [],
      }),
    ).toEqual({
      title: '🔔 Talita aguarda um orçamento',
      url: '/?conversa=conversation-1',
      tag: 'pendency-1',
    });

    expect(
      pushPayloadFor({
        tenantId: 'tenant-1',
        pendencyId: 'pendency-2',
        kind: 'HUMAN_REQUEST',
        conversationId: null,
        contactName: null,
        reasonCode: 'HUMAN_REQUESTED',
        sequence: 1,
        recipients: [],
      }),
    ).toMatchObject({ title: '🔔 Um cliente aguarda um atendimento', url: '/', tag: 'pendency-2' });
  });
});
