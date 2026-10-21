# Continuidade pelo Gate — Neon Free e PRs

Checkpoint preventivo em 21/10/2026. Trabalho **em andamento**, sem aprovação de prontidão operacional.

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
- `pulso-neon-release`: `integration/pulso2-neon-free-20261020` em `fb5948bed4b1ce7086fa01242cb160f07dd42382`, PR #254, árvore limpa na última conferência.
- `pulso-neon-audit`: `docs/neon-live-audit-20261020`, PR #255. Evidências iniciais publicadas em `4571f22`; este checkpoint e a decisão humana posterior serão commitados em seguida.
- Issue de autoridade #251; comentário com evidências: https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/251#issuecomment-6319761575.
- Relatório: `docs/audits/2026-10-21-neon-pr-readiness.md`.
- PR #256 em `0832aa5a3e5c5385fc388a5cac8e2ab612924938` contém patches de dependências, fixtures e isolamento entre suítes, além de configuração de agentes.

## PRs e evidências de CI

16 PRs abertas no início: #179, #202, #226, #230, #242, #243, #245, #246, #248, #249, #250, #252, #253, #254, #255, #256. Nenhuma fechada ou integrada nesta tarefa até este checkpoint.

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
3. Preparar candidata que inclua correções de segurança/testes de #256 e otimizações #254; revisar conflitos, preservar histórico e documentar exatamente quais PRs foram incorporadas.
4. Conferir/provisionar identidade e tenant da base nova, Auth e binding Meta, sem recuperar conversas antigas. Nunca imprimir segredos.
5. Medir polling, probes `/readiness`, painel e jobs; comprovar que Neon consegue suspender quando ocioso. Worker econômico prevê fallback de 15 minutos, preservando durabilidade e wakes após commit.
6. Apresentar versão exata, ambiente, ações e rollback antes de merge/deploy/cutover conforme regras de produção; não confundir autorização para base nova com aprovação de qualquer release ainda não revisada.
7. Fechar PRs substituídas somente após comprovar preservação na sucessora; manter branches, sem exclusão destrutiva. Não declarar todas resolvidas antes disso.

## Monitor de limite

Automação `salvar-continuidade-no-gate-antes-do-limite` criada ACTIVE nesta conversa, frequência de dez minutos. Primeiro saldo consultado: 16% restante na janela de 300 minutos. Use `get_usage_limits` para saldo atual; não inferir de tokens ou do relógio. A automação é periódica e depende da disponibilidade do app/ferramentas/orçamento; não há garantia de interceptar exatamente 8% nem de cobrir outros chats.
