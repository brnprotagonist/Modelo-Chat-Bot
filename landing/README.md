# Site público da Pulso

O site é o `site.html` do Claude Design aprovado pelo Brian em 10/12/2026 (`docs/design/claude-design-20261210/`). A página é estática e não precisa instalar dependências.

## Arquivos

- `index.html`: o `site.html` do design, com o CSS da página embutido e o script de animação em arquivo externo.
- `site.js`: o script de animação do design, extraído do `index.html` sem mudança de comportamento (a CSP do servidor estático bloqueia script inline).
- `pulso.css`: cópia exata do `pulso.css` do design.
- `fonts/`: Plus Jakarta Sans servida pela própria origem (`fonts.css`, licença em `OFL.txt`).
- `assets/`: logo, favicon e imagem de compartilhamento.

O `index.html` difere do design só nestes pontos:

- os links de demonstração apontam para os endereços reais. `entrar.html#criar` vira `https://pulsozap.online/painel/cadastro`. `entrar.html` e `index.html` viram `https://pulsozap.online/painel/`. A política de privacidade vira `https://pulsozap.online/privacidade/`;
- o Google Fonts virou a fonte local;
- o `<script>` inline virou `<script src="site.js" defer></script>`, com o conteúdo intacto em `site.js` (caminho relativo: funciona no servidor da VM e na pasta publicada no Cloudflare Pages);
- o `<head>` tem `canonical` e as tags Open Graph para a prévia do link no WhatsApp.

Para mudar o visual, mude primeiro o design e copie de novo. O teste `e2e/landing.spec.ts` falha quando o site se afasta do `site.html`.

## Publicação

Endereço público: `https://pulsozap.online/`

A landing é servida pelo servidor estático do painel na VM (`apps/web/static-server.mjs`, diretório `landing/` da release), atrás do túnel em `pulsozap.online`. O projeto Cloudflare Pages `pulso` (`pulso-ewb.pages.dev`) fica apenas como endereço antigo, sem publicação nova. O mapa completo está em `docs/engineering/dominio-pulsozap.md`.

## Abrir localmente

Na raiz do repositório:

```bash
python3 -m http.server 4173 -d landing
```

Depois abra `http://127.0.0.1:4173/` no navegador.

## Validar

```bash
pnpm exec playwright test e2e/landing.spec.ts
```

O smoke Playwright sobe um servidor estático próprio, sem build e sem banco. Ele prova:

- a igualdade com o design;
- os metadados e os CTAs reais;
- nenhuma requisição externa e nenhum erro de console;
- nenhuma rolagem horizontal em 320, 390, 1280 e 1440 px.
