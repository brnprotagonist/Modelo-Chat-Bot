# Publicação das correções da auditoria

Data: **03/10/2026**. Autorização explícita do usuário: “pode subir em produção, e logo apos vamos validar etapa por etapa”.

## Release publicada

- Candidata: `/home/ubuntu/pulso/releases/20261003-c9a7d42`, commit `c9a7d42`.
- Anterior: `/home/ubuntu/pulso/releases/238-009f124`, preservada para rollback da aplicação.
- Branch `fix/audit-hardening` publicada no GitHub; não houve merge na linha principal.
- Arquivo preparado por `git archive HEAD`; alteração não commitada em `AGENTS.md` preservada fora do pacote.
- Dependências instaladas com `pnpm install --frozen-lockfile`, Node 26.9.0 e pnpm 11.22.0.
- Lint, typecheck da API/painel/Eve e build do painel passaram no servidor. Preflight passou no checkout local; no arquivo de release sem `.git`, esse script não consegue consultar os arquivos versionados.
- Eve foi empacotada copiando `.output` para `dist`, caminho exigido por `start-production.ts`.

## Backup, migrations e troca

Backup privado pré-migration: `/home/ubuntu/.config/pulso/backups/20261003-c9a7d42/production-before.dump`, diretório 0700, arquivo 0600, 276.533 bytes. Não é artefato público nem arquivo do repositório.

Restore completo passou em PostgreSQL 18 descartável sem rede: **21 migrations e 25 tabelas públicas** recuperadas. O container de restore foi removido depois da verificação. Isso comprova a restauração do dump, sem comparar contagens de todas as linhas nem comprovar recuperação nativa do Neon.

A primeira tentativa de migration falhou em `CREATE TABLE IF NOT EXISTS schema_migrations` com `3F000: no schema has been selected to create in`; a transação foi revertida e o rollback operacional retomou imediatamente a aplicação anterior, saudável. A conexão utilizada era pooled. Probes posteriores confirmaram role com USAGE/CREATE no schema `public` e passaram nas conexões pooled e direta, sem reproduzir o erro; causa exata não demonstrada. A repetição usou conexão direta do mesmo Neon somente para migrations, sem modificar `runtime.env`.

`pnpm release:migrate-and-check` passou pela conexão direta: **23 migrations aplicadas**, incluindo `0020_team_permissions_rls` e `0021_notification_recovery`. As migrations ajustam políticas de equipe e permitem o estado `UNCERTAIN` das notificações; não removem tabelas/colunas. Rollback de aplicação não desfaz migrations.

Troca atômica de `current` e início de API/painel às **19:15:59 UTC / 16:15:59 BRT**. Tunnel não reiniciado. Gate não reconfigurado. Modelo, runtime, worker e proteção de allowlist preservados.

## Verificação externa

- API `/health`: HTTP 200, `status=ok`.
- API `/readiness`: HTTP 200, `status=ready`, `database=ok`.
- Painel `https://pulsoadm.dashblock.fun`: HTTP 200, assets `index-BwNwpqOh.js` e `index-ClRjOOe5.css`.
- Painel `/api/me` sem sessão: HTTP 401.
- Eve local `/eve/v1/health`: HTTP 200, `ok=true`, `status=ready`.
- API, painel e tunnel: serviços de usuário `active/running`, `NRestarts=0` na verificação das 19:16 UTC.
- Banco consultado novamente: 23 migrations. `SALES_AGENT_RUNTIME=eve`, `SALES_WORKER_ENABLED=true`, modelo `deepseek/deepseek-v4.1-flash`, allowlist presente.

## Validação acompanhada pendente

1. Login no painel, logout e recarga para comprovar invalidação real da sessão; entrar novamente.
2. Mensagem pelo contato autorizado, resposta entregue no WhatsApp e sincronização no painel.
3. Áudio e foto: recebimento, processamento e visualização autenticada.
4. Orçamento: solicitação, aprovação humana e confirmação de entrega.
5. Pagamento: comprovante não confirma sozinho; confirmação autorizada e venda ganha uma única vez.
6. Takeover/handoff: IA silenciosa em `HUMAN_ACTIVE`; retorno à IA conforme regra aprovada.
7. Equipe/permissões, notificações, privacidade e consistência das métricas.
8. Checklist do tenant/número real, treinamento e aceite de Daniel antes do go-live.

Nenhuma mensagem WhatsApp ou inferência paga foi executada neste deploy. A disponibilidade técnica foi validada; a jornada completa e o aceite do cliente continuam pendentes.
