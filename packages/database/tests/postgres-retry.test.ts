import { describe, expect, it } from 'vitest';
import { isPostgresDeadlock, retryOnDeadlockOnce } from '../src/sales.js';

/** O Postgres cancela uma das transações do deadlock com o código 40P01. */
function deadlock(): Error {
  return Object.assign(new Error('deadlock detected'), { code: '40P01' });
}

describe('retryOnDeadlockOnce', () => {
  it('repete uma vez o pedido de orçamento cancelado por deadlock', async () => {
    let calls = 0;
    const result = await retryOnDeadlockOnce(async () => {
      calls += 1;
      if (calls === 1) throw deadlock();
      return 'pedido';
    });
    expect(result).toBe('pedido');
    expect(calls).toBe(2);
  });

  it('repete uma vez a automação de CRM recuperada pelo painel', async () => {
    let calls = 0;
    const result = await retryOnDeadlockOnce(async () => {
      calls += 1;
      if (calls === 1) throw deadlock();
      return true;
    });
    expect(result).toBe(true);
    expect(calls).toBe(2);
  });

  it('não repete um erro que não é deadlock', async () => {
    let calls = 0;
    await expect(
      retryOnDeadlockOnce(async () => {
        calls += 1;
        throw new Error('conexão caiu');
      }),
    ).rejects.toThrow('conexão caiu');
    expect(calls).toBe(1);
  });

  it('não mascara um segundo deadlock', async () => {
    let calls = 0;
    await expect(
      retryOnDeadlockOnce(async () => {
        calls += 1;
        throw deadlock();
      }),
    ).rejects.toMatchObject({ code: '40P01' });
    expect(calls).toBe(2);
  });

  it('reconhece só o código 40P01', () => {
    expect(isPostgresDeadlock(deadlock())).toBe(true);
    expect(isPostgresDeadlock(Object.assign(new Error('timeout'), { code: '57014' }))).toBe(false);
    expect(isPostgresDeadlock(new Error('deadlock detected'))).toBe(false);
    expect(isPostgresDeadlock(null)).toBe(false);
  });
});
