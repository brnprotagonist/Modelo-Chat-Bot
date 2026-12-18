import { describe, expect, it } from 'vitest';

// Guarda: este arquivo .tsx só roda se o include do Vitest cobrir .tsx.
describe('vitest include .tsx', () => {
  it('processa JSX', () => {
    const elemento = <span>olá</span>;
    expect(elemento.type).toBe('span');
    expect(elemento.props.children).toBe('olá');
  });
});
