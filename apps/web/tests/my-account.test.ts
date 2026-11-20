import { describe, expect, it } from 'vitest';
import { myAccountErrorMessage } from '../src/my-account';

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 400 });
}

describe('myAccountErrorMessage', () => {
  it('a senha atual errada tem mensagem própria, sem código técnico', async () => {
    expect(await myAccountErrorMessage(response({ code: 'INVALID_PASSWORD' }), 'padrão')).toBe(
      'Senha atual incorreta.',
    );
  });

  it('reaproveita os erros traduzidos do acesso', async () => {
    expect(await myAccountErrorMessage(response({ code: 'PASSWORD_TOO_SHORT' }), 'padrão')).toBe(
      'A senha precisa ter pelo menos 8 caracteres.',
    );
  });

  it('código desconhecido e corpo inválido usam o texto de quem chamou', async () => {
    expect(await myAccountErrorMessage(response({ code: 'SOMETHING_NEW' }), 'padrão')).toBe(
      'padrão',
    );
    expect(await myAccountErrorMessage(new Response('não é json'), 'padrão')).toBe('padrão');
  });
});
