# Deploy em produção do hardening do painel — 23/09/2026

Issue: #164.
PR funcional: #168.

## Objetivo

Publicar no painel administrativo da Pulso as recomendações Strong da revisão Astra para consistência de sessão, isolamento de contexto assíncrono, escopo correto de rascunhos, expiração segura de sessão e recuperação de falhas de ações.

## Escopo publicado

- transições de suporte serializadas e validadas antes de trocar o tenant visível/ativo;
- respostas assíncronas de conversas, coleções, métricas e ações vinculadas ao contexto que as originou;
- rascunhos de mensagem, orçamento, pagamento e nova oportunidade vinculados à identidade real do alvo;
- `401` autenticado expira a sessão somente quando pertence à geração atual, sem derrubar um login mais novo;
- `403` não força logout e `503` continua recuperável;
- ações de login, suporte, plataforma e equipe sempre deixam estado de carregamento em falhas de transporte/resposta;
- mensagens humanas preservam a proteção existente de idempotência e envio incerto.

## Revisão Astra

A primeira revisão pós-implementação encontrou duas corridas adicionais importantes:

1. uma validação atrasada de suporte poderia restaurar uma sessão já expirada;
2. um `401` atrasado de uma sessão antiga poderia derrubar um login novo.

As duas foram corrigidas com geração monotônica de sessão e testes de regressão dedicados.

A nova revisão focada do Astra concluiu que os dois achados anteriores estavam resolvidos e não encontrou regressão concreta de corretude ou segurança dentro do escopo revisado.

## Validação antes do merge

Validação local concluída antes da publicação:

```text
apps/web typecheck: PASS
eslint: PASS
prettier changed files: PASS
production build: PASS
git diff --check: PASS
Playwright: 35 testes carregados; 35 skipped por ausência de TEST_DATABASE_URL no host local
```

O build de produção do painel foi executado com:

```text
VITE_API_BASE_URL=https://pulsoadm.pages.dev
```

O bundle publicado inclui o Pages Worker que mantém `/api/*` same-origin e encaminha as requisições para a API Railway controlada.

## GitHub

Commit funcional: `81634784bab11c512afa9976a19c7058231cebf5`.

Merge da PR #168 em `main`: `2173404422af2bee99f26e154073ef019d94e2d8`.

Os jobs do GitHub Actions ficaram vermelhos porque não iniciaram por bloqueio externo de billing/spending limit da conta GitHub. As anotações dos jobs registraram que nenhuma etapa foi iniciada. A validação local e a revisão final do Astra passaram antes do merge.

## Cloudflare Pages

Projeto canônico: `pulsoadm`.

Deployment de produção:

```text
23496472-f4af-4a12-b70e-bfda4bf7f1c7
```

Branch: `main`.

Source commit: `2173404`.

URL do deployment:

```text
https://23496472.pulsoadm.pages.dev
```

URL canônica:

```text
https://pulsoadm.pages.dev
```

O navegador de smoke carregou a tela de login normalmente e confirmou os assets novos:

```text
/assets/index-uS0yu0AZ.js
/assets/index-Bm53lJ2S.css
```

## Smoke pós-deploy

O proxy same-origin foi validado em navegador real:

```text
GET https://pulsoadm.pages.dev/api/me
-> {"error":"unauthenticated"}
```

Esse retorno sem sessão confirma que `/api/*` chegou ao backend protegido em vez de cair na SPA.

A API Railway permaneceu saudável:

```text
GET /health
-> {"status":"ok"}

GET /readiness
-> {"status":"ready","database":"ok"}
```

Não houve mudança funcional de backend nesta PR, portanto nenhum redeploy manual do Railway foi necessário para publicar o hardening do painel.

## Resultado

O hardening do painel previsto pelo Astra está publicado no ambiente canônico da Pulso e o fluxo técnico Pages -> `/api/*` -> Railway permanece operacional.
