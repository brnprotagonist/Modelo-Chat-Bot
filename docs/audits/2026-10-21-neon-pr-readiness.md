# Neon Free e PRs: prontidão em 21/10/2026

Status: **BLOQUEADO PARA RETOMADA OPERACIONAL**. Este relatório não encerra a Issue #251 nem aprova publicação.

## Decisão humana posterior à auditoria inicial

Em 21/10/2026, o usuário informou que as conversas eram somente de teste, dispensou seu backup/recuperação e autorizou recomeçar em projeto Neon Free com o backend existente. Aproveitar o destino já criado evita abrir outro projeto desnecessariamente. A ausência do histórico de conversas deixa de bloquear essa retomada. Não foi autorizada contratação paga; reduzir consultas ociosas e medir consumo continuam prioridades. Identidade administrativa, membership, tenant, binding Meta e configuração segura continuam necessários para operar. Nenhum dado legado foi apagado.

O usuário também pediu checkpoint de continuidade no GitHub quando a janela Codex de cinco horas se aproximar de 8%–7% restante, antes de chegar a 5%. Foi criada a automação ativa `salvar-continuidade-no-gate-antes-do-limite`, com verificação a cada dez minutos nesta conversa. Ela deve escrever `docs/handoffs/CONTINUAR-NO-GATE.md`, fazer commit/push pelo Gate e avisar com link confirmado. A consulta inicial retornou 84% consumidos, 16% restantes. O agendamento não garante detecção em tempo real nem cobertura de todas as outras conversas.

## Escopo e versões

Verificação conduzida pelo Gate, com pesquisa e triagem delegadas ao Codex WebGPT. Orca IDE não foi usado nesta preparação, conforme orientação humana. Nenhum modelo Astra foi solicitado. Conta GitHub conferida: `brnprotagonist`.

- Repositório: `brnprotagonist/Modelo-Chat-Bot`.
- `main` local observado: `2667a53d67664a8ee8cb403d90a0e83d71065fd8`.
- Candidata #254: `fb5948bed4b1ce7086fa01242cb160f07dd42382`.
- Base desta atualização documental, PR #255: `565b8cad86a6aeb8182998258267af4b1a7de857`.
- PR #256 observado: `0832aa5a3e5c5385fc388a5cac8e2ab612924938`.

Os worktrees existentes foram inventariados. O worktree desta auditoria estava limpo e foi reutilizado. Não houve alteração de banco, plano, runtime, permissões ou dados de clientes.

## Evidência atual

Observações pelo console autenticado e comandos locais, aproximadamente 12h17–12h28, America/Sao_Paulo.

| Verificação | Evidência | Resultado |
| --- | --- | --- |
| API pública | `curl.exe` em `https://pulso-api.dashblock.fun/readiness` | HTTP 503; `not-ready`, `database:error` |
| Legado | Console da organização e overview individual | `pulso-controlled` pausado após franquia mensal; 110,09 CU-h e 106,84 MB; oito databases na branch `main` |
| Consumo da organização | Console | 110,54 CU-h; 0,14 GB; métricas agregadas, sujeitas a atraso |
| Destino `Modelo-Chat-Bot` | Overview, branch `production` | Free, PostgreSQL 18, 0,44 CU-h, 34,47 MB, histórico 697,41 kB |
| Schema do destino | SQL somente leitura | 23 migrations; 27 tabelas públicas |
| RLS do destino | Catálogo PostgreSQL | 26 tabelas com RLS; somente `schema_migrations` sem RLS |
| Dados de negócio | Contagens agregadas | tenants=0; memberships=0; conversations=0; messages=0 |
| Visibilidade das contagens | `pg_roles`, `current_user` | `neondb_owner` com `rolbypassrls=true`; zeros não explicados por filtragem RLS |
| Recuperação do destino | Backup & Restore | Janela de seis horas; nenhum snapshot ou agendamento |
| Recuperação do legado | Backup & Restore | Um snapshot manual de `main`, 20/10/2026 19h52min47s UTC, 106,84 MB, sem expiração; não restaurado nesta tarefa |
| API local | `http://127.0.0.1:3001/readiness` | Conexão recusada; evidência de ontem não revalidada |
| Backup independente local | Busca em `chatbot 3`, profundidade até quatro, excluindo dependências e dados do PostgreSQL local | Nenhum `.dump`, `.backup`, `.sql.gz` ou `.sql.zip` encontrado; não exclui backups remotos ou em outras pastas |

Habilitar RLS nas tabelas não comprova sozinho o isolamento pelo papel utilizado pela aplicação. O papel administrativo usado apenas na auditoria ignora RLS; o papel real da API e os testes de autorização permanecem critérios de validação.

## SQL executado

Todas as consultas foram cercadas por `BEGIN READ ONLY` e `ROLLBACK`. Foram lidos apenas metadados e contagens, sem conteúdo de clientes.

```sql
SELECT current_database() AS database,
  (SELECT count(*) FROM public.schema_migrations) AS migrations,
  (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') AS public_tables,
  (SELECT count(*) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relrowsecurity) AS rls_tables;

SELECT (SELECT count(*) FROM tenants) AS tenants,
  (SELECT count(*) FROM memberships) AS memberships,
  (SELECT count(*) FROM conversations) AS conversations,
  (SELECT count(*) FROM messages) AS messages;

SELECT current_user AS role, r.rolsuper, r.rolbypassrls,
  pg_has_role(current_user, 'neon_superuser', 'member') AS neon_superuser
FROM pg_roles r WHERE rolname = current_user;

SELECT c.relname AS table_without_rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;
```

## Limites e recuperação sem custo

As fontes oficiais consultadas pelo agente de pesquisa informam franquia Free de 100 CU-h por projeto/mês e suspensão quando esgotada. Branches do mesmo projeto não reiniciam essa franquia. Autosuspend por inatividade não é recuperação de suspensão por quota. O console atual confirma o bloqueio do legado; a data exata de renovação não foi obtida nesta tarefa e não deve ser prometida.

Fontes: [Neon Plans](https://neon.com/docs/introduction/plans), [Pricing](https://neon.com/pricing), [Consumption limits](https://neon.com/docs/guides/consumption-limits), [Cost optimization](https://neon.com/docs/introduction/cost-optimization).

Não foi demonstrado mecanismo gratuito que antecipe a renovação da quota esgotada. Preservar o legado até recuperar acesso é o caminho que mantém possibilidade de reconciliação. Usar o destino como ambiente isolado é possível, mas apontar a operação para ele agora significaria começar sem os dados de negócio contados acima. Isso exige uma decisão humana sobre continuidade, e não pode ser tratado como restauração concluída.

O script existente `scripts/backup-restore-drill.ts` exige origem acessível e destino vazio distinto; exporta com `pg_dump`, restaura com `pg_restore` e compara contagens das tabelas públicas. Ele apaga o dump temporário ao terminar. Portanto, o drill não substitui a preservação separada de um backup independente, nem comprova recuperação de todas as identidades gerenciadas pelo provedor Auth.

## Critérios restantes da Issue #251

- [x] Definir continuidade: usuário dispensou recuperar conversas de teste e autorizou base nova no Free.
- [ ] Validar identidade, tenant e configuração da base nova; backup das conversas antigas dispensado pelo usuário.
- [ ] Validar ledger por versão, constraints, papel da API, isolamento entre tenants e autorização.
- [ ] Integrar e revisar as otimizações de workers com testes verdes para a versão exata proposta.
- [ ] Validar retries, leases, reinício, idempotência, notificações e retorno humano de 15 minutos.
- [ ] Medir autosuspend e CU-h com clientes ociosos, painel e probes de readiness considerados.
- [ ] Apresentar versão, ambiente, ações e rollback para autorização antes de produção.
- [ ] Após autorização, executar cutover/migrations aplicáveis, readiness 200 e smoke real de painel/WhatsApp.

Não criar contas adicionais, contratar plano, remover dados, desativar segurança ou trocar o banco de produção para esconder a indisponibilidade.

## PRs

Foram encontradas 16 PRs abertas: #179, #202, #226, #230, #242, #243, #245, #246, #248, #249, #250, #252, #253, #254, #255 e #256. O levantamento inicial mostra checks verdes em #254 e #256, falhas em diversas branches antigas e duas PRs sem checks registrados. Isso não equivale a revisão semântica ou autorização de merge.

A cadeia de bases de implementação observada é #248 → #249 → #254 → #255. Encerrar ou integrar uma dessas PRs sem considerar as bases pode prejudicar a revisão das seguintes. A triagem independente e a verificação local serão registradas abaixo ao terminarem.

## Verificação local da candidata

O executor Codex WebGPT informou, para `fb5948bed4b1ce7086fa01242cb160f07dd42382`:

| Comando | Resultado informado |
| --- | --- |
| `pnpm exec vitest run --project api idle-worker-scheduler.test.ts release-readiness.test.ts` | Código 0; 10 testes passaram |
| `pnpm exec vitest run --project api sales-worker.test.ts` | Código 0; 19 passaram e 19 ignorados sem `TEST_DATABASE_URL` |
| `pnpm typecheck` | Código 0 |
| `python scripts/validate-preflight.py` | Código 0 |
| `git diff --exit-code` e `git diff --cached --exit-code` | Código 0 |

O coordenador reconferiu que o worktree da candidata permanece limpo. Os resultados acima são os checks reportados pelo executor, não prova de integração real com Neon. A validação dos casos ignorados com PostgreSQL local foi solicitada separadamente.

Nesta atualização exclusivamente documental, o coordenador executou `git diff --check`, Prettier nos dois documentos alterados e o preflight; todos retornaram código 0.

## Consolidação e repasse com 8% restante

Ao atingir 8% restante na janela Codex de cinco horas, o coordenador preservou a combinação de #254 e #256 em `fefcf7a`, branch `integration/neon-free-ready-20261021`, **PR draft #257**. Foram resolvidos conflitos de fixtures/dependências, preservados Fastify 5.12.5 e os testes mais recentes da candidata, incorporado isolamento de schemas de teste e regenerado o lockfile com overrides únicos. Os 10 testes de scheduler/readiness passaram nesta combinação; os demais gates continuam pendentes. Nenhuma das 16 PRs originais foi fechada ou integrada em main. O ponto de continuidade está em [CONTINUAR-NO-GATE](../handoffs/CONTINUAR-NO-GATE.md).

## Subsequent verification on 21/10/2026 (PR #257)

- Candidate combined commit fefcf7a initially failed CI run 39628202708: 270/272 tests passed, with two RLS test role errors (42P01). Dependency audit at high level, preflight, typecheck, lint and formatting passed; evals, migration/restore and E2E did not execute in that failed run.
- Root cause: per-file test schemas introduced in #256, while assistant RLS test roles still received schema and table grants on public. Test-only fix in commit 13b340e grants to current_schema() in both test cases, without modifying product RLS or production roles.
- PostgreSQL local disposable test database: focused tests 15/15 after the final fix; full Vitest 272/272 across 39 files, exit code 0. Prettier check and Git diff check passed. Read-only independent review using Codex GPT-6.1 Sol found no specific defects in the RLS test patch. No Astra used.
- Public API readiness independently rechecked by Gate: HTTP 503. No cutover, migration, production change or paid Neon upgrade.
- PR #257 remains a draft until new CI/evals/migration/restore/E2E and product smoke gates are confirmed. These local results are not proof of autosuspend or cost savings in Neon Free.
