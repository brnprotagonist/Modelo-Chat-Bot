# Meu Assistente - corte controlado da Issue #273 (22/10/2026)

## Autorizacao e escopo
- O usuario autorizou expressamente a publicacao para teste na empresa `Pulso - Homolog`.
- PR #274 integrado na `main` pelo commit `3c4ec7620a0bbe893ebdb3154bdc13986260fb7c`. Os dois runs de CI passaram: Vitest 293/293, Playwright 53/53, Core/Client Evals, typecheck, lint, preflight, migration/restore.
- WABA, webhook, Meta, numero de futura coexistencia final 4565 e PR #269 permaneceram intocados.

## OCI e aplicacao
- Release atual: `/home/ubuntu/pulso/releases/20261022-3c4ec76` (symlink `/home/ubuntu/pulso/current`).
- Release anterior preservada: `/home/ubuntu/pulso/releases/20261022-8160076`.
- Novo painel compilado com `VITE_API_BASE_URL=https://pulsoadm.dashblock.fun` e Eve compilada com o alias dist correto.
- Corte atomico do symlink, restart somente da API e do painel; API, painel e tunel ativos. Resultado interno em `/tmp/pulso-issue273-cutover.json`.
- Backup da configuracao privada anterior em `/home/ubuntu/.config/pulso/backups/runtime.env.before-issue273-20261022`, modo 600.

## Neon Free
- Backup previo privado `/home/ubuntu/.config/pulso/backups/neon-before-issue273-20261022.dump`, 237002 bytes, SHA-256 `3f15428a9f2576f09a1f043eb7080cbe8ce9c958f1f34ba550bdba25beff7814`, verificado por `pg_restore --list` (450 linhas TOC).
- Migration 0025 aditiva aplicada por `release-migrate-and-check`: 27 migrations verificadas.
- Consulta somente leitura: tenant `pulso-homolog` ACTIVE, exatamente 1 OWNER, 1 Playbook ativo, 0 perfis publicados (a primeira publicacao cabe ao usuario).
- RLS ENABLE e FORCE nas tabelas `assistant_profile_versions` e `assistant_profile_active`.
- Flags ja existentes: draft, simulador e catalogo ativados; catalogo restrito ao tenant `pulso-homolog`.

## Smoke e limites
- Endpoints publicos `https://pulso-api.dashblock.fun/health`, `/readiness` e `https://pulsoadm.dashblock.fun/` responderam HTTP 200.
- Sem sessao, rotas `/api/settings/assistant` e `/api/settings/assistant/catalog` retornaram 401, como esperado.
- Nenhum perfil, preco de exemplo, Playbook novo ou mensagem WhatsApp foi publicado; dados financeiros e allowlist nao foram alterados.
- O fluxo autenticado no navegador com a sessao pessoal do OWNER deve ser validado pelo proprio usuario; smoke 401 sem sessao nao equivale a validacao de escrita/autenticacao em producao.
- Rollback aplicativo: retornar `current` para release 20261022-8160076 e reiniciar API/painel. Migration aditiva e snapshots sao preservados; restauracao destrutiva do banco nao foi autorizada.

## Teste do proprietario
Acessar `https://pulsoadm.dashblock.fun` e selecionar `Pulso - Homolog`. Em Meu Assistente, criar/salvar rascunho, testar previa gratuita, publicar com confirmacao, consultar historico e rollback. Usar apenas informacoes e precos aprovados pelo proprietario; modo real da IA pode consumir creditos.
