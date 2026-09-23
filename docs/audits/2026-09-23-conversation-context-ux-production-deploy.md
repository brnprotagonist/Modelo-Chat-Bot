# Deploy em produção — takeover e contexto legível do painel — 23/09/2026

Issue: #171.  
PR funcional: #172.

## Objetivo

Publicar no painel ADM da Pulso o ajuste solicitado para a tela `Conversas`: colocar `Assumir conversa` junto ao aviso de atendimento pela IA e substituir o despejo técnico de memória comercial por um resumo legível para pessoas não técnicas, preservando o contrato visual já aprovado.

## Escopo publicado

- `Assumir conversa` aparece no rodapé do chat, imediatamente abaixo do aviso de `AI_ACTIVE`;
- o contexto lateral não duplica a ação de takeover em `AI_ACTIVE`;
- `Devolver para IA` continua disponível quando o operador atual controla a conversa;
- `Resumo da IA` foi substituído por `Resumo do atendimento`;
- fatos comerciais são apresentados com rótulos humanos, cinco itens principais e detalhes adicionais recolhíveis;
- o painel mantém a paleta semântica aprovada: azul informativo, amarelo/laranja para atenção/contexto e verde para ação/sucesso;
- o backend continua sendo a autoridade sobre autorização e estado da conversa.

## GitHub

Commit funcional: `5d0cec83c3d05df7c109ea966ca7b98f29bf8b46`.

Merge da PR #172 em `main`: `8210a6f8491ead12efb725e467af1805a24967f9`.

Os jobs `engineering` e `preflight` do GitHub Actions não iniciaram etapas. A anotação do próprio GitHub informou bloqueio externo de Billing/spending limit da conta. Antes do merge, a validação local registrou:

```text
@pulso/web typecheck: PASS
ESLint dos arquivos tocados: PASS
Prettier: PASS
build de produção: PASS
preflight: PASS
git diff --check: PASS
Playwright focado: 2 testes carregados; 2 skipped por ausência de TEST_DATABASE_URL no host
```

## Cloudflare Pages

Projeto canônico: `pulsoadm`.

Deployment de produção:

```text
2db2e8d5-59f6-4d01-89e9-dc208601a8a7
```

Branch: `main`.  
Source commit: `8210a6f`.

URL do deployment:

```text
https://2db2e8d5.pulsoadm.pages.dev
```

URL canônica:

```text
https://pulsoadm.pages.dev
```

O build foi gerado com:

```text
VITE_API_BASE_URL=https://pulsoadm.pages.dev
```

Assets servidos no smoke:

```text
/assets/index-YvYi0Rqv.js
/assets/index-DAyIsKmn.css
```

O JavaScript servido em produção foi inspecionado em Chromium e confirmou:

```text
Resumo do atendimento: presente
Assumir conversa: presente
A IA está atendendo. Para responder como humano, assuma a conversa.: presente
Resumo da IA: ausente
```

## Smoke pós-deploy

A URL canônica carregou a tela de login em Chromium real.

O proxy same-origin continuou chegando ao backend protegido:

```text
GET https://pulsoadm.pages.dev/api/me
-> {"error":"unauthenticated"}
```

A API Railway permaneceu saudável:

```text
GET /health
-> {"status":"ok"}

GET /readiness
-> {"status":"ready","database":"ok"}
```

Não houve alteração funcional de backend nesta entrega, portanto nenhum redeploy manual do Railway foi necessário.

O smoke pós-deploy não autenticou uma conta administrativa real. A presença do código novo no bundle foi confirmada em produção e os fluxos autenticados de takeover/resumo possuem regressões E2E versionadas; neste host elas ficaram skipped por ausência do banco isolado `TEST_DATABASE_URL`.

## Resultado

A alteração da issue #171 está publicada no painel canônico da Pulso, com o novo takeover no rodapé do chat e o resumo comercial legível servido pelo deployment de produção acima.
