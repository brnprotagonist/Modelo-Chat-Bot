# Rollout de produção — hardening Astra + DeepSeek

Data: 22/09/2026
Status: backend/worker publicado; painel aguardando reautenticação operacional do Cloudflare Pages.

## Código publicado

- PR #139: `fix: apply Astra architecture recommendations`;
- merge em `main`: `aa2c38a4118f76e1b7c8ff35271f6094ac012005`;
- todos os gates `preflight` e `engineering` ficaram verdes antes do merge.

## Backend e worker

O Railway publicou o merge em produção e depois fez um redeploy do mesmo commit com a configuração de modelo atualizada.

- deployment ativo: `0eec1f47-5bf3-42c4-b1ab-194a0dd511c0`;
- `AI_GATEWAY_MODEL=deepseek/deepseek-v4.1-flash`;
- `SALES_WORKER_ENABLED=true`;
- a allowlist de teste continua configurada;
- `/health`: HTTP 200;
- `/readiness`: HTTP 200 com banco pronto.

Um smoke isolado pelo mesmo adapter de decisão do runtime confirmou que `deepseek/deepseek-v4.1-flash` aceita a saída estruturada da Pulso e retornou uma decisão válida (`REPLY_ONLY`, sem handoff). O smoke não enviou mensagem de WhatsApp.

## Painel Cloudflare Pages

O build de produção do painel passou com `VITE_API_BASE_URL=https://pulsoadm.pages.dev` a partir do mesmo merge.

O deploy direto no projeto canônico `pulsoadm` ficou bloqueado porque a sessão OAuth do perfil Cloudflare da Pulso expirou. O perfil Wrangler atualmente autenticado pertence a outra conta e, por segurança, nenhum projeto novo foi criado e nenhum deploy foi feito na conta errada.

A publicação do painel deve ser retomada somente após reautenticar o perfil correto do Cloudflare. Até lá, o backend/worker e o WhatsApp de teste não dependem dessa publicação para processar mensagens.
