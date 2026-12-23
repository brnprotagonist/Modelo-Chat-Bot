import { describe, expect, it } from 'vitest';
import { waitingCustomerHeadline, waitingCustomerLine } from '../src/human-attention-notice.js';

const openedAt = new Date(Date.now() - 12.5 * 60_000).toISOString();

function item(overrides: Record<string, unknown>) {
  return {
    id: 'item',
    kind: 'HUMAN_REQUEST',
    pendencyId: 'pendency',
    conversationId: 'conversation',
    contact: { name: 'Talita', whatsappUserId: '5511999990000' },
    openedAt,
    reasonCode: null,
    quote: null,
    payment: null,
    requestText: null,
    policyLimit: null,
    ...overrides,
  } as Parameters<typeof waitingCustomerLine>[0];
}

describe('linha de Clientes esperando você', () => {
  it('mostra o orçamento com o resumo e o tempo', () => {
    expect(
      waitingCustomerLine(
        item({ kind: 'QUOTE_REQUEST', quote: { requestId: 'q1', summary: 'Sofá 3 lugares' } }),
      ),
    ).toBe('Talita aguarda o valor de Sofá 3 lugares · há 12 min');
  });

  it('usa o nome padrão quando o orçamento não tem resumo', () => {
    expect(
      waitingCustomerLine(
        item({ kind: 'QUOTE_REQUEST', quote: { requestId: 'q1', summary: null } }),
      ),
    ).toBe('Talita aguarda o valor de um orçamento · há 12 min');
  });

  it('mostra a condição pedida e o limite da política', () => {
    expect(
      waitingCustomerLine(
        item({
          kind: 'POLICY_EXCEPTION',
          requestText: '15% de desconto',
          policyLimit: '5% de desconto',
        }),
      ),
    ).toBe('Talita pediu 15% de desconto · seu máximo é 5% de desconto · há 12 min');
  });

  it('cai no texto sem dados quando a política não tem limite', () => {
    expect(waitingCustomerLine(item({ kind: 'POLICY_EXCEPTION' }))).toBe(
      'Talita pediu uma condição fora da sua política · há 12 min',
    );
  });

  it('mostra o valor do comprovante', () => {
    expect(
      waitingCustomerLine(
        item({
          kind: 'PAYMENT_VERIFICATION',
          payment: {
            verificationId: 'v1',
            amountCents: 15_000,
            notIdentifiedMessage: 'Confira',
          },
        }),
      ),
    ).toContain('enviou comprovante de R$');
    expect(
      waitingCustomerLine(
        item({
          kind: 'PAYMENT_VERIFICATION',
          payment: {
            verificationId: 'v1',
            amountCents: 15_000,
            notIdentifiedMessage: 'Confira',
          },
        }),
      ),
    ).toContain('150,00');
  });

  it('mostra a pergunta sem resposta', () => {
    expect(
      waitingCustomerLine(
        item({ kind: 'UNANSWERED_QUESTION', requestText: 'Vocês trabalham com couro?' }),
      ),
    ).toBe('Talita perguntou: “Vocês trabalham com couro?” · há 12 min');
  });

  it('mostra a emergência com o pet como relato, não como pergunta', () => {
    const emergency = item({
      kind: 'UNANSWERED_QUESTION',
      reasonCode: 'Emergência com o pet do cliente',
      requestText: 'o Thor comeu chocolate agora!!',
    });
    expect(waitingCustomerLine(emergency)).toBe(
      'Talita relatou uma emergência: “o Thor comeu chocolate agora!!” · há 12 min',
    );
    expect(waitingCustomerHeadline(emergency)).toBe('Emergência: fale com o cliente agora');
  });

  it('distingue pedido de pessoa de reclamação', () => {
    expect(waitingCustomerLine(item({ kind: 'HUMAN_REQUEST' }))).toBe(
      'Talita quer falar com você · há 12 min',
    );
    expect(
      waitingCustomerLine(
        item({
          kind: 'HUMAN_REQUEST',
          reasonCode: 'Cliente fez reclamação, pediu reembolso ou ameaçou cancelar',
        }),
      ),
    ).toBe('Talita fez uma reclamação · há 12 min');
  });
});
