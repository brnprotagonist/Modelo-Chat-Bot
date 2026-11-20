import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ForgotPasswordForm,
  authErrorMessage,
  normalizeEmail,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordProblem,
  passwordStrength,
  readAuthError,
} from '../src/access-form';

describe('normalizeEmail', () => {
  it('tira os espaços e passa para minúsculas antes de enviar', () => {
    expect(normalizeEmail('  Maria.Silva@Example.TEST \n')).toBe('maria.silva@example.test');
  });

  it('trata campo vazio como string vazia', () => {
    expect(normalizeEmail(null)).toBe('');
  });
});

describe('passwordProblem', () => {
  it('exige senha em todo lugar, convite incluído', () => {
    expect(passwordProblem('')).toBe('Informe uma senha.');
    expect(passwordProblem('a'.repeat(PASSWORD_MIN_LENGTH - 1))).toBe(
      'A senha precisa ter pelo menos 8 caracteres.',
    );
  });

  it('aceita de 8 a 128 caracteres', () => {
    expect(passwordProblem('a'.repeat(PASSWORD_MIN_LENGTH))).toBeNull();
    expect(passwordProblem('a'.repeat(PASSWORD_MAX_LENGTH))).toBeNull();
    expect(passwordProblem('a'.repeat(PASSWORD_MAX_LENGTH + 1))).toBe(
      'A senha pode ter no máximo 128 caracteres.',
    );
  });
});

describe('passwordStrength', () => {
  it('indica fraca, média e forte por tamanho e variedade', () => {
    expect(passwordStrength('curta')).toEqual({ score: 1, label: 'Fraca' });
    expect(passwordStrength('segredo-teste')).toEqual({ score: 2, label: 'Média' });
    expect(passwordStrength('senha-com-variedade-1A')).toEqual({ score: 3, label: 'Forte' });
  });

  it('senha longa de uma só variedade continua média', () => {
    expect(passwordStrength('a'.repeat(20))).toEqual({ score: 2, label: 'Média' });
  });
});

describe('Turnstile no "esqueci a senha"', () => {
  function forgot(siteKey: string) {
    return renderToStaticMarkup(
      createElement(ForgotPasswordForm, {
        busy: false,
        siteKey,
        onSubmit: async () => true,
        onBack: () => {},
      }),
    );
  }

  it('sem site key, a tela de redefinir senha não mostra widget', () => {
    const markup = forgot('');
    expect(markup).toContain('Redefinir senha');
    expect(markup).toContain('Enviar código');
    expect(markup).not.toContain('data-testid="turnstile-widget"');
    expect(markup).not.toContain('disabled');
  });

  it('com site key, o widget aparece e o envio espera o token', () => {
    const markup = forgot('site-key-teste');
    expect(markup).toContain('data-testid="turnstile-widget"');
    expect(markup).toContain('disabled');
  });
});

describe('authErrorMessage', () => {
  it('traduz o código do Neon e nunca devolve o código técnico', () => {
    expect(authErrorMessage('INVALID_EMAIL_OR_PASSWORD')).toBe('E-mail ou senha inválidos.');
    expect(authErrorMessage('TOO_MANY_ATTEMPTS')).toBe(
      'Muitas tentativas. Tente de novo em alguns minutos.',
    );
    expect(authErrorMessage('PASSWORD_TOO_SHORT')).toBe(
      'A senha precisa ter pelo menos 8 caracteres.',
    );
  });

  it('código desconhecido deixa o texto padrão da tela decidir', () => {
    expect(authErrorMessage('SOMETHING_NEW_FROM_NEON')).toBeNull();
    expect(authErrorMessage(undefined)).toBeNull();
    expect(authErrorMessage(42)).toBeNull();
  });

  it('mostra quanto tempo falta quando a API responde 429', async () => {
    const response = new Response(
      JSON.stringify({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 600 }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    );
    await expect(readAuthError(response, 'padrão')).resolves.toBe(
      'Muitas tentativas. Tente de novo em 10 minutos.',
    );
  });

  it('explica a falha do captcha no cadastro', async () => {
    const response = new Response(JSON.stringify({ code: 'TURNSTILE_FAILED' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
    await expect(readAuthError(response, 'padrão')).resolves.toBe(
      'Não foi possível confirmar que você não é um robô. Tente de novo.',
    );
  });
});
