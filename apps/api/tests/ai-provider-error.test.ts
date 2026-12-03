import { describe, expect, it } from 'vitest';
import {
  aiProviderFailureFromError,
  classifyAiProviderFailure,
} from '../src/sales/ai-provider-error.js';

/**
 * Orçamento do provedor é bloqueio imediato, sem retry e com aviso ao dono.
 * Crédito esgotado do Vercel AI Gateway entra na mesma classificação: a Eve o
 * descreve como `insufficient_funds` ou "A positive credit balance is
 * required", fora do `quota_for_entity_exceeded` do provedor.
 */
describe('classificação de falha do provedor de IA', () => {
  it('trata HTTP 402 como orçamento mesmo com mensagem desconhecida', () => {
    expect(
      classifyAiProviderFailure({ statusCode: 402, message: 'Payment required by the gateway' }),
    ).toBe('BUDGET');
  });

  it('reconhece crédito esgotado do gateway como orçamento', () => {
    expect(classifyAiProviderFailure({ code: 'insufficient_funds' })).toBe('BUDGET');
    expect(
      classifyAiProviderFailure({
        message: 'A positive credit balance is required to process requests.',
      }),
    ).toBe('BUDGET');
    expect(aiProviderFailureFromError({ cause: { type: 'insufficient_funds' } })).toBe('BUDGET');
  });

  it('mantém o 429 como limite de taxa e ignora falhas sem sinal de provedor', () => {
    expect(classifyAiProviderFailure({ statusCode: 429 })).toBe('RATE_LIMIT');
    expect(classifyAiProviderFailure({ message: 'Invalid request' })).toBeNull();
    expect(classifyAiProviderFailure({ statusCode: 400, message: 'Bad request' })).toBeNull();
  });
});
