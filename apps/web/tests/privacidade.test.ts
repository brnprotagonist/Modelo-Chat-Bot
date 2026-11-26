import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccessLegalFooter } from '../src/access-form';

const pageUrl = new URL('../public/privacidade/index.html', import.meta.url);

describe('link da política de privacidade no login', () => {
  it('aponta para /privacidade/ com o texto visível', () => {
    const markup = renderToStaticMarkup(createElement(AccessLegalFooter));
    expect(markup).toContain('href="/privacidade/"');
    expect(markup).toContain('Política de privacidade');
  });
});

describe('página pública da política de privacidade', () => {
  it('traz todas as seções obrigatórias e a data de vigência', async () => {
    const html = await readFile(pageUrl, 'utf8');
    for (const section of [
      'Quem somos',
      'Quais dados tratamos',
      'Qual é o papel da Pulso',
      'Para que usamos os dados',
      'Base legal',
      'Com quem compartilhamos',
      'Por quanto tempo guardamos',
      'Segurança',
      'Seus direitos',
      'Cookies e sessão do painel',
      'Dados do Google Agenda',
      'Alterações desta política',
      'Contato',
    ]) {
      expect(html).toContain(section);
    }
    expect(html).toContain('26/11/2026');
  });

  it('nomeia os fornecedores e o contato de privacidade', async () => {
    const html = await readFile(pageUrl, 'utf8');
    for (const supplier of [
      'Meta',
      'Kapso',
      'Neon',
      'Backblaze B2',
      'Vercel AI Gateway',
      'Resend',
      'Oracle Cloud Infrastructure',
      'Cloudflare Tunnel',
    ]) {
      expect(html).toContain(supplier);
    }
    expect(html).toContain('contato@dashblock.fun');
  });

  it('explica os prazos de retenção aprovados', async () => {
    const html = await readFile(pageUrl, 'utf8');
    expect(html).toContain('30 dias');
    expect(html).toContain('90 dias');
    expect(html).toContain('12 meses');
    expect(html).toContain('PRIVACY_REQUEST');
  });

  it('traz a frase literal de Uso Limitado do Google e o link da política', async () => {
    const html = await readFile(pageUrl, 'utf8');
    const text = html
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    expect(text).toContain(
      'O uso e a transferência, pela Pulso, de informações recebidas das APIs do Google para qualquer outro app obedecerão à Política de Dados do Usuário dos Serviços de API do Google, incluindo os requisitos de Uso Limitado.',
    );
    expect(html).toContain('https://developers.google.com/terms/api-services-user-data-policy');
    expect(html).toContain('https://myaccount.google.com/permissions');
  });
});
