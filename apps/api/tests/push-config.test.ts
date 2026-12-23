import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { EMERGENCY_REASON_CODE, type PushNotificationDispatch } from '@pulso/database';
import { createWebPushAdapter, WEB_PUSH_TIMEOUT_MS } from '../src/notifications/push.js';
import { pushPayloadFor } from '../src/notifications/worker.js';
import { parseWebPushConfig } from '../src/push-config.js';

const vapid = generateVAPIDKeys();
const config = {
  publicKey: vapid.publicKey,
  privateKey: vapid.privateKey,
  subject: 'mailto:teste@example.test',
};

const subscription = { id: 'sub-1', endpoint: 'https://push.test/1', p256dh: 'p', auth: 'a' };
const payload = {
  title: 'Talita está esperando você 💬',
  body: 'Quer um orçamento seu. Toque para responder.',
  url: '/?conversa=abc',
  tag: 'pend-1',
};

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

function dispatch(overrides: Partial<PushNotificationDispatch> = {}): PushNotificationDispatch {
  return {
    tenantId: 'tenant-1',
    pendencyId: 'pendency-1',
    kind: 'QUOTE_REQUEST',
    conversationId: 'conversation-1',
    contactName: 'Talita',
    reasonCode: null,
    sequence: 0,
    subject: null,
    recipients: [],
    ...overrides,
  };
}

describe('push payload', () => {
  it('QUOTE_REQUEST com assunto: nome, título e valor do item pedido', () => {
    expect(pushPayloadFor(dispatch({ subject: 'Lavagem de carro' }))).toEqual({
      title: 'Talita está esperando você 💬',
      body: 'Quer saber o valor de Lavagem de carro. Toque para responder.',
      url: '/?conversa=conversation-1',
      tag: 'pendency-1',
    });
  });

  it('QUOTE_REQUEST sem assunto: orçamento genérico', () => {
    expect(pushPayloadFor(dispatch())).toEqual({
      title: 'Talita está esperando você 💬',
      body: 'Quer um orçamento seu. Toque para responder.',
      url: '/?conversa=conversation-1',
      tag: 'pendency-1',
    });
  });

  it('PAYMENT_VERIFICATION: comprovante para conferir no painel', () => {
    const payload = pushPayloadFor(
      dispatch({ kind: 'PAYMENT_VERIFICATION', reasonCode: 'PAYMENT_PROOF_SENT' }),
    );
    expect(payload.title).toBe('Talita mandou um comprovante 💸');
    expect(payload.body).toBe('Confira se o pagamento caiu e confirme no painel.');
  });

  it('HUMAN_REQUEST: cliente quer falar com o dono', () => {
    const payload = pushPayloadFor(
      dispatch({ kind: 'HUMAN_REQUEST', reasonCode: 'HUMAN_REQUESTED' }),
    );
    expect(payload.title).toBe('Talita quer falar com você 🙋');
    expect(payload.body).toBe('A IA segue atendendo o resto. Toque para assumir a conversa.');
  });

  it('UNANSWERED_QUESTION com assunto: a pergunta do cliente entre aspas', () => {
    const payload = pushPayloadFor(
      dispatch({ kind: 'UNANSWERED_QUESTION', subject: 'Vocês atendem aos sábados?' }),
    );
    expect(payload.title).toBe('Talita tem uma pergunta para você 🤔');
    expect(payload.body).toBe('“Vocês atendem aos sábados?” Só você sabe responder.');
  });

  it('emergência com o pet: aviso e lembrete começam com "Urgente:"', () => {
    const emergency = dispatch({
      kind: 'UNANSWERED_QUESTION',
      reasonCode: EMERGENCY_REASON_CODE,
      subject: 'socorro, o Thor comeu uma barra de chocolate agora!!',
    });
    expect(pushPayloadFor(emergency)).toMatchObject({
      title: 'Urgente: Talita relatou uma emergência 🚨',
      body: '“socorro, o Thor comeu uma barra de chocolate agora!!” Fale com o cliente agora.',
    });
    expect(pushPayloadFor({ ...emergency, sequence: 1 }).title).toBe(
      'Urgente: Talita ainda está esperando você ⏰',
    );
    expect(pushPayloadFor({ ...emergency, subject: null }).body).toBe(
      'É uma emergência com o pet. Fale com o cliente agora.',
    );
  });

  it('KNOWLEDGE_GAP sem assunto: a IA precisa da resposta do dono', () => {
    const payload = pushPayloadFor(
      dispatch({ kind: 'CRITICAL_BLOCK', reasonCode: 'KNOWLEDGE_GAP' }),
    );
    expect(payload.title).toBe('Talita tem uma pergunta para você 🤔');
    expect(payload.body).toBe('A IA precisa da sua resposta para continuar a venda.');
  });

  it('KNOWLEDGE_CONFLICT com assunto: mesmo texto da pergunta em espera', () => {
    const payload = pushPayloadFor(
      dispatch({
        kind: 'CRITICAL_BLOCK',
        reasonCode: 'KNOWLEDGE_CONFLICT',
        subject: 'O valor do site é o mesmo na loja?',
      }),
    );
    expect(payload.title).toBe('Talita tem uma pergunta para você 🤔');
    expect(payload.body).toBe('“O valor do site é o mesmo na loja?” Só você sabe responder.');
  });

  it('outro CRITICAL_BLOCK: decisão que só o dono pode tomar', () => {
    const payload = pushPayloadFor(
      dispatch({ kind: 'CRITICAL_BLOCK', reasonCode: 'SALES_DECISION_REJECTED' }),
    );
    expect(payload.title).toBe('Talita precisa de você ⚠️');
    expect(payload.body).toBe('Tem uma decisão que só você pode tomar. Toque para ver.');
  });

  it('AI_PROVIDER_BUDGET: IA parada vale em qualquer sequência, sem lembrete', () => {
    const expected = {
      title: 'A IA parou de responder ⚠️',
      body: 'O crédito do provedor acabou. Responda os clientes pelo WhatsApp até ele voltar.',
      url: '/?conversa=conversation-1',
      tag: 'pendency-1',
    };
    expect(
      pushPayloadFor(dispatch({ kind: 'CRITICAL_BLOCK', reasonCode: 'AI_PROVIDER_BUDGET' })),
    ).toEqual(expected);
    expect(
      pushPayloadFor(
        dispatch({ kind: 'CRITICAL_BLOCK', reasonCode: 'AI_PROVIDER_BUDGET', sequence: 1 }),
      ),
    ).toEqual(expected);
  });

  it('lembrete de 15 minutos: título próprio e o corpo do aviso na hora', () => {
    expect(pushPayloadFor(dispatch({ subject: 'Lavagem de carro', sequence: 1 }))).toEqual({
      title: 'Talita ainda está esperando você ⏰',
      body: 'Já faz 15 minutos. Quer saber o valor de Lavagem de carro. Toque para responder.',
      url: '/?conversa=conversation-1',
      tag: 'pendency-1',
    });
  });

  it('nome todo em minúsculas ganha maiúscula em cada palavra', () => {
    expect(pushPayloadFor(dispatch({ contactName: 'bryan' })).title).toBe(
      'Bryan está esperando você 💬',
    );
    expect(pushPayloadFor(dispatch({ contactName: 'bryan silva' })).title).toBe(
      'Bryan Silva está esperando você 💬',
    );
    // Nome já capitalizado no cadastro fica como está.
    expect(pushPayloadFor(dispatch({ contactName: 'Talita' })).title).toBe(
      'Talita está esperando você 💬',
    );
  });

  it('partícula do nome todo em minúsculas fica minúscula, salvo a primeira palavra', () => {
    expect(pushPayloadFor(dispatch({ contactName: 'maria da silva' })).title).toBe(
      'Maria da Silva está esperando você 💬',
    );
    expect(pushPayloadFor(dispatch({ contactName: 'maria de souza e silva' })).title).toBe(
      'Maria de Souza e Silva está esperando você 💬',
    );
    expect(pushPayloadFor(dispatch({ contactName: 'da silva' })).title).toBe(
      'Da Silva está esperando você 💬',
    );
  });

  it('sem nome do contato, o aviso fala em "Um cliente"', () => {
    expect(
      pushPayloadFor(
        dispatch({ kind: 'HUMAN_REQUEST', contactName: null, conversationId: null, sequence: 1 }),
      ),
    ).toEqual({
      title: 'Um cliente ainda está esperando você ⏰',
      body: 'Já faz 15 minutos. A IA segue atendendo o resto. Toque para assumir a conversa.',
      url: '/',
      tag: 'pendency-1',
    });
  });

  it('assunto longo é cortado em 60 caracteres com reticências, espaços colapsados', () => {
    const collapsed = `Lavagem de carro ${'premium '.repeat(20)}`.replace(/\s+/g, ' ').trim();
    const expectedSubject = `${collapsed.slice(0, 59)}…`;
    const payload = pushPayloadFor(
      dispatch({ subject: `  Lavagem\nde   carro ${'premium '.repeat(20)}  ` }),
    );
    expect(expectedSubject).toHaveLength(60);
    expect(payload.body).toBe(`Quer saber o valor de ${expectedSubject}. Toque para responder.`);
  });
});
