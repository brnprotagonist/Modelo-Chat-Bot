# Hotfix de produção — mídia no modo suporte

Data: 26/09/2026

Issue: #209

PR: #210

Commit funcional: `b5cd43f1f3a869ff847a6905b1aad79290853eef`

## Sintoma

No modo suporte da plataforma, a conversa carregava normalmente, mas imagens, áudios e documentos quebravam. Os logs de produção mostraram o detalhe da conversa com HTTP 200 e as rotas `/api/conversations/:id/media/:mediaId` retornando HTTP 403 na mesma sessão.

## Causa

O preview usava `img src`, `audio src` e `a href` diretamente na rota protegida. Essas requisições nativas do navegador não carregam o header customizado `x-pulso-support-tenant`, exigido para o contexto `PLATFORM_SUPPORT`.

## Correção

A mídia passa a ser buscada pelo `apiFetch` já usado pelo painel. Esse cliente preserva cookies e adiciona automaticamente o tenant de suporte. A resposta vira uma object URL local para renderização/abertura e é revogada no cleanup.

Nenhuma política RLS ou regra de autorização foi afrouxada.

## Validação

```text
regressão web: 1/1 PASS
lint: PASS
typecheck: PASS
suite padrão: 105 passed / 118 skipped
preflight: PASS
format: PASS
build web produção: PASS
```

## Cloudflare Pages

Deployment:

```text
d695aca8-32c7-481a-b87a-6a3919d56807
```

Source:

```text
b5cd43f
```

URL canônica:

```text
https://pulsoadm.pages.dev
```

Smoke:

```text
GET / = 200
GET /api/me sem sessão = 401 esperado
bundle canônico contém o novo cliente protegido de mídia
```
