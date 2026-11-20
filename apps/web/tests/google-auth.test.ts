import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  GOOGLE_ACCOUNT_HAS_PASSWORD_MESSAGE,
  GoogleAuthButton,
  readGoogleAuthCapability,
  socialCallbackError,
} from '../src/access-form';
import { accountSignInMethods } from '../src/my-account';

describe('Google capability gate (#376)', () => {
  it('só liga com `google: true` explícito', () => {
    expect(readGoogleAuthCapability({ google: true })).toBe(true);
    expect(readGoogleAuthCapability({ google: false })).toBe(false);
    expect(readGoogleAuthCapability({ google: 'true' })).toBe(false);
    expect(readGoogleAuthCapability({})).toBe(false);
    expect(readGoogleAuthCapability(null)).toBe(false);
  });

  it('sem capacidade, nenhum botão aparece e o acesso por senha continua', () => {
    const markup = renderToStaticMarkup(
      createElement(GoogleAuthButton, { available: false, callbackURL: 'http://localhost:5173/' }),
    );
    expect(markup).toBe('');
  });

  it('com capacidade, mostra "Continuar com Google"', () => {
    const markup = renderToStaticMarkup(
      createElement(GoogleAuthButton, { available: true, callbackURL: 'http://localhost:5173/' }),
    );
    expect(markup).toContain('Continuar com Google');
  });
});

describe('retorno do OAuth', () => {
  it('conta existente sem vínculo recebe o convite para o login por senha', () => {
    expect(socialCallbackError('account_not_linked')).toBe(GOOGLE_ACCOUNT_HAS_PASSWORD_MESSAGE);
  });

  it('outros erros não vazam código técnico', () => {
    expect(socialCallbackError('invalid_code')).toBe(
      'Não foi possível entrar com o Google. Entre com e-mail e senha.',
    );
    expect(socialCallbackError(null)).toBeNull();
  });
});

describe('accountSignInMethods', () => {
  it('reconhece conta só Google, sem senha', () => {
    expect(accountSignInMethods([{ providerId: 'google' }])).toEqual({
      password: false,
      google: true,
    });
  });

  it('conta vinculada mantém a senha', () => {
    expect(accountSignInMethods([{ providerId: 'credential' }, { providerId: 'google' }])).toEqual({
      password: true,
      google: true,
    });
  });

  it('resposta inesperada mantém o formulário de hoje', () => {
    expect(accountSignInMethods(null)).toBeNull();
    expect(accountSignInMethods([])).toBeNull();
    expect(accountSignInMethods({ accounts: [] })).toBeNull();
  });
});
