# Site público da Pulso

O site é o `site.html` do Claude Design aprovado pelo Brian em 10/12/2026 (`docs/design/claude-design-20261210/`). A página é estática e não precisa instalar dependências.

## Arquivos

- `index.html`: o `site.html` do design, com o CSS da página e o script de animação embutidos.
- `pulso.css`: cópia exata do `pulso.css` do design.
- `fonts/`: Plus Jakarta Sans servida pela própria origem (`fonts.css`, licença em `OFL.txt`).
- `assets/`: logo, favicon e imagem de compartilhamento.

O `index.html` difere do design só nestes pontos:

- os links de demonstração apontam para os endereços reais. `entrar.html#criar` vira `https://pulsoadm.dashblock.fun/cadastro`. `entrar.html` e `index.html` viram `https://pulsoadm.dashblock.fun/`. A política de privacidade vira `https://pulsoadm.dashblock.fun/privacidade/`;
- o Google Fonts virou a fonte local;
- o `<head>` tem `canonical` e as tags Open Graph para a prévia do link no WhatsApp.

Para mudar o visual, mude primeiro o design e copie de novo. O teste `e2e/landing.spec.ts` falha quando o site se afasta do `site.html`.

## Publicação

Endereço público: `https://pulso-ewb.pages.dev/`

A hospedagem usa o projeto Cloudflare Pages `pulso`, por deploy direto. Publique só os arquivos públicos (`index.html`, `pulso.css`, `assets/`, `fonts/`) no branch de produção `integration/pulso-release-candidate`. O wiki tem o procedimento e a conta.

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
