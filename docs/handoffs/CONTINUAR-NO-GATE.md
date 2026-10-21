# Continuidade pelo Gate — Neon Free e PRs

> Histórico superado: a troca do Neon e o teste real de WhatsApp foram concluídos. O usuário retirou Orca e OpenCode/OpenCoach do desenvolvimento. Não executar as orientações antigas de delegação abaixo. O estado vigente está em `docs/CURRENT-STATE.md`; o fluxo direto Gate + Codex está em `docs/WORKFLOW.md`.

Checkpoint de repasse em 21/10/2026, aproximadamente 12h42, America/Sao_Paulo. O saldo Codex chegou a **8% restante** na janela de cinco horas (92% consumidos). Trabalho **em andamento**, sem aprovação de prontidão operacional.

## Pedido e decisões humanas

- Preparar Neon Free e resolver todas as PRs abertas antes de novas funções.
- Usar Gate e Codex WebGPT nesta preparação; Orca IDE somente para desenvolvimento de funções/código.
- Não usar Astra sem permissão.
- Manter registros no GitHub `brnprotagonist/Modelo-Chat-Bot`, conta `brnprotagonist`, usando Gate para operações locais/GitHub.
- Conversas antigas são de teste: usuário dispensou backup/recuperação e autorizou recomeçar em base Neon Free. Não contratar plano pago.
- Otimizar chamadas ociosas e comprovar economia; não basta mudar para um banco vazio.
- Ao detectar aproximadamente 8%–7% restante na janela Codex de cinco horas, atualizar este arquivo, fazer commit/push e avisar o usuário antes de 5%.

## Estado observado

- API pública `https://pulso-api.dashblock.fun/readiness`: HTTP 503, `not-ready`, `database:error`.
- SSH existente `ubuntu@147.15.75.34` funciona em BatchMode. Release atual: `/home/ubuntu/pulso/releases/20261006-6c5624c`.
- Os serviços são **user services**: `systemctl --user is-active pulso-api.service pulso-panel.service pulso-dashblock-tunnel.service` retornou active para os três. Não confundir com system services, que aparecem inactive.
- Neon legado `pulso-controlled`: Free, suspenso, 110,09 CU-h / 106,84 MB, oito databases, snapshot manual de 20/10/2026 19h52min47s UTC preservado. Não foi excluído nem restaurado.
- Neon destino existente `Modelo-Chat-Bot`, projeto `lively-sun-90257364`, branch `production`: Free, PostgreSQL 18, 0,44 CU-h / 34,47 MB.
- SQL somente leitura confirmou 23 migrations, 27 tabelas públicas, RLS em 26. Exceção: `schema_migrations`.
- Destino tem zero tenants, memberships, conversations e messages, confirmado com sessão BYPASSRLS. Agora pode ser preparado como base nova por decisão humana; falta provisionar identidade/tenant/configuração.
- Console autenticado está aberto em uma nova aba Brave. Ponte Skills Browser estava desconectada; desktop do Gate funcionou. Não imprimir connection strings ou secrets.

## Git e trabalho salvo

- Clone/worktrees em `C:/Users/paz e fé/Documents/ChatGPT/chatbot 3/`.
- `pulso-repo`: `main` em `2667a53d67664a8ee8cb403d90a0e83d71065fd8`.
- `pulso-neon-release`: agora está em `integration/neon-free-ready-20261021`, publicada no origin, commit `fefcf7a`. A branch anterior de #254 permanece em `fb5948bed4b1ce7086fa01242cb160f07dd42382`.
- `pulso-neon-audit`: `docs/neon-live-audit-20261020`, PR #255. Evidências iniciais em `4571f22`, decisão humana e primeiro checkpoint em `7af5847`. Esta atualização de repasse será commitada antes da entrega.
- Issue de autoridade #251; comentário com evidências: https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/251#issuecomment-6319761575.
- Relatório: `docs/audits/2026-10-21-neon-pr-readiness.md`.
- PR #256 em `0832aa5a3e5c5385fc388a5cac8e2ab612924938` contém patches de dependências, fixtures e isolamento entre suítes, além de configuração de agentes.

### Consolidação preparada

O commit `fefcf7a` integra #256 à candidata #254, sem alterar main. Conflitos foram resolvidos preservando as fixtures mais avançadas da candidata (identidades `auth-payments-*`, helpers determinísticos de fallback, personalidades/simulador) e Fastify 5.12.5. O setup de schemas isolados e os timeouts de banco de #256 foram incorporados. Um conflito semântico gerou dois blocos YAML `overrides`; foi corrigido para bloco único, preservando patches mais recentes de fast-uri 3.1.8/4.1.5, undici 7.29.1/8.10.2, source-map-js 1.2.2, Vite 7.3.7 e esbuild 0.28.1. Lockfile regenerado com `pnpm install --lockfile-only --ignore-scripts` (código 0).

A primeira tentativa de merge falhou por objeto ausente no clone parcial; `git fetch --refetch --no-filter origin` recuperou os objetos. O merge foi completado e commitado, sem conflito pendente nesse ponto. `git diff --cached --check` passou após remover uma linha vazia extra. Testes executados pelo coordenador na consolidação: `pnpm exec vitest run --project api idle-worker-scheduler.test.ts release-readiness.test.ts`, **10/10 passaram**. Ainda não foram executados typecheck, lint, auditoria de dependências, suíte completa PostgreSQL, evals ou E2E desta combinação exata. Não reutilizar checks de #254/#256 como aprovação da combinação.

## PRs e evidências de CI

16 PRs abertas no início: #179, #202, #226, #230, #242, #243, #245, #246, #248, #249, #250, #252, #253, #254, #255, #256. Nenhuma dessas PRs foi fechada ou integrada em main nesta tarefa. A consolidação foi salva no novo **PR draft #257**, `integration/neon-free-ready-20261021`, commit `fefcf7a`: https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/257. Existem, portanto, 17 PRs abertas após criar a candidata; não afirmar que a fila foi resolvida.

- Cadeia: #248 → #249 → #254 → #255. Ancestralidade de #248/#249/#254 dentro de #255 confirmada por Git.
- #252 não é ancestral de #255; há sobreposição de patches e commits posteriores, comparar conteúdo antes de fechar.
- As demais branches documentais não são ancestrais de #255; não presumir que sejam redundantes.
- #254 e #256 tinham checks verdes no inventário inicial.
- Run #255 `39500943265`: E2E falhou (`expect(...).not.toBeNull()` em platform-admin-support); 27 evals passaram no mesmo log.
- Run #252 `39498375517`: auditoria encontrou 35 vulnerabilidades (13 high). #256 já contém correções de Fastify/undici/fast-uri/source-map-js/Vite, ainda não integradas à candidata.
- Log antigo de #179 indisponível; não inventar causa comum para todas as falhas.

## Validação local e processos

Executor informou na candidata #254: 10 testes scheduler/readiness passaram; sales-worker 19 passaram/19 ignorados sem DB; typecheck e preflight passaram. O coordenador reconferiu árvore limpa.

PostgreSQL local estava parado. Foi iniciado com script existente `node postgres.mjs start` em `test-tools`; retornou PostgreSQL 18.4 em 127.0.0.1:55432 e leitura/escrita temporária com rollback nos bancos locais de teste. Não usa Neon.

Foi iniciado `run-release.mjs r20261021worker apps/api/tests/sales-worker.test.ts`, com variáveis de conexão remota removidas. O subprocesso pai atingiu timeout de 20s; o status permaneceu `running` e o log apenas mostrou início do Vitest. **Não afirmar conclusão.** Conferir processos e artefatos em `test-tools/r20261021worker.*`; não iniciar execução duplicada sem verificar.

Checks documentais no `pulso-neon-audit`: `git diff --check`, Prettier dos documentos e `python scripts/validate-preflight.py` passaram antes da atualização deste checkpoint; repetir após editar.

Os subagentes foram encerrados. A triagem remota Codex WebGPT encontrou limitação HTTP 429 no Native2 e não completou revisão independente; o coordenador consultou GitHub diretamente pelo Gate. Não tratar a tabela do subagente como auditoria completa.

## Próximos passos

1. Ler AGENTS.md, CONTEXT.md, CURRENT-STATE, WORKFLOW e gate de produto no worktree correto; preservar trabalho alheio e confirmar status/HEAD.
2. Resolver estado da execução local pendente e validar otimizações com PostgreSQL descartável, sem usar Neon para testes comuns.
3. Continuar a candidata `integration/neon-free-ready-20261021` em `pulso-neon-release`; #254 e #256 já foram integradas localmente/publicadas no commit `fefcf7a`. Executar revisão independente e os gates restantes da combinação exata. Incorporar a atualização documental de #255 e demais documentos únicos somente com revisão e prova de preservação.
4. Conferir/provisionar identidade e tenant da base nova, Auth e binding Meta, sem recuperar conversas antigas. Nunca imprimir segredos.
5. Medir polling, probes `/readiness`, painel e jobs; comprovar que Neon consegue suspender quando ocioso. Worker econômico prevê fallback de 15 minutos, preservando durabilidade e wakes após commit.
6. Apresentar versão exata, ambiente, ações e rollback antes de merge/deploy/cutover conforme regras de produção; não confundir autorização para base nova com aprovação de qualquer release ainda não revisada.
7. Fechar PRs substituídas somente após comprovar preservação na sucessora; manter branches, sem exclusão destrutiva. Não declarar todas resolvidas antes disso.

## Monitor de limite

Automação `salvar-continuidade-no-gate-antes-do-limite` criada ACTIVE nesta conversa, frequência de dez minutos. Saldos consultados: 16%, depois 12%, agora 8% restante na janela de 300 minutos. Use `get_usage_limits` para saldo atual; não inferir de tokens ou do relógio. A automação é periódica e depende da disponibilidade do app/ferramentas/orçamento; não há garantia de interceptar exatamente 8% nem de cobrir outros chats.

## Continuation after handoff (21/10/2026)

- Gate confirmed nine pre-existing worktrees; main, candidate and audit worktrees were clean before modifications.
- PR #257 originally failed remote CI 39628202708 with 270/272 passing; two tests assumed the public schema instead of the isolated per-file schema.
- Candidate patch committed and pushed as 13b340e (two test files only); focused PostgreSQL tests now pass 15/15, complete Vitest pass 272/272 in 39 files. Independent Codex GPT-6.1 Sol read-only review found no specific defects. No Astra.
- Audit documents from #255 incorporated without discarding the candidate's CURRENT-STATE update. Production /readiness remains HTTP 503.
- Still required: verify new PR #257 remote CI, evals, migration/restore, E2E, Neon idle CU-h/autosuspend, identity/tenant/Auth/Meta binding and approved live smoke. No merge/main, deploy or cutover performed.

## Fechamento da triagem e validacoes da candidata (21/10/2026)

- Responsavel via Gate e GitHub CLI autenticado: `brnprotagonist`. Unico worktree editado: `pulso-neon-release` na branch `integration/neon-free-ready-20261021`; `main` e outros worktrees preservados.
- Fix RLS em testes: `13b340e`. Suite PostgreSQL descartavel: **272/272 testes Vitest em 39 arquivos** (apos reproduzir e corrigir falhas dos schemas isolados), 15/15 testes RLS focados; typecheck, lint, preflight e formatacao verdes no workflow remoto anterior. Codex GPT-6.1 Sol revisou **somente o patch RLS** sem defeitos concretos. A tentativa de revisao independente ampla dos workers foi interrompida pelo limite do Codex; nao marcar esse requisito como cumprido.
- O workflow remoto `39631779829` (commit `ea22428`) terminou com jobs engineering e preflight verdes, incluindo `pnpm test`, Core/Client Evals, migrations/readiness local, backup/restore drill, build e Playwright E2E. Versoes posteriores nesta branch acrescentaram **somente documentos e arquivos historicos**; cada novo HEAD precisa do respectivo check remoto final.
- PRs fechadas com sucessora e comentarios, preservando suas branches: **#179, #202, #226, #230, #242, #243, #245, #246, #248, #249, #250, #252, #253, #254, #255 e #256**. Todos os conteudos utiles foram incorporados, registrados como historico ou mantidos nas branches. Artefatos de Gate/OCI aposentado ficam em `docs/archive/2026-10-01-gate-oci-rollback/`, inativos. **Somente a PR draft #257 segue aberta**; a issue #251 nao foi encerrada.
- O endpoint publico `https://pulso-api.dashblock.fun/readiness` foi rechecado e segue **HTTP 503** na API antiga. O projeto novo existente Neon Free (ultima leitura autenticada: 23 migrations, 27 tabelas, 26 com RLS, sem tenants/memberships/conversas) ainda nao foi ligado a producao. Conversas antigas eram testes e estao dispensadas de backup/recuperacao conforme autorizacao humana; isso nao dispensa ensaio de recuperacao da nova release.
- Gates ainda pendentes: revisao independente ampla dos workers, prova observada de autosuspend/CU-h no novo projeto, papel da API e isolamento RLS com usuario de aplicacao, identidade e sessao verificadas do fundador, membership OWNER/PLATFORM_ADMIN, tenant de teste, associacao Meta Phone Number ID/WABA sem webhook duplicado, e smoke real de painel/WhatsApp. Nenhum upgrade pago, merge em main, deploy, mudanca de DATABASE_URL ou envio Meta real.
- Para eventual autorizacao de producao, apresentar **commit exato do #257, ambiente destino, operacoes de migracao/binding/publicacao, rollback e evidencias das validacoes faltantes**, e aguardar autorizacao humana explicita antes de qualquer acao. Orca fica reservado para desenvolvimento de funcoes; nao foi utilizado nesta preparacao. Astra nao foi utilizado.

## Follow-up: idle quota and Auth, 21 Oct 2026

- Run 39635085334 for fddc135: engineering and preflight SUCCESS.
- Free target usage 0.44 CU-h / 34.47 MB, scale-to-zero after 5 minutes, inactive periods observed in Neon UI; no backend connected, so savings under load are unproven.
- Exactly one Better Auth user exists but EMAIL VERIFIED=false. Founder action required before admin/owner grants.
- Visible dashboard/conversation/metrics/settings still query every 3 seconds, workers wake every 15 minutes and /readiness probes query SQL. Monthly compute cap may be exhausted even if worker scheduler tests pass.
- Full finding and estimates: docs/audits/2026-10-21-neon-idle-auth-followup.md. Prioritize polling improvement through Orca; then measure with isolated candidate and request explicit production authorization. No cutover or deploy.
