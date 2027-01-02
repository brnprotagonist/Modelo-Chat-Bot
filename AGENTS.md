# Pulso

A Pulso é um vendedor virtual multi-tenant para WhatsApp. Atende o cliente da empresa, entende a necessidade, conduz a venda e chama uma pessoa quando a decisão exige autoridade humana. O Brian é o dono do produto e tem a palavra final.

## Memória do projeto

Decisões, restrições, preferências do Brian e fatos operacionais datados ficam em `memory/events/`, mantidos pela skill `project-wiki`. Antes de decidir, consulte o wiki (`index` ou `search`); para registrar ou revisar uma conclusão, use `add` ou `supersede`. Release ativa, IDs da Meta, endpoints e estado do ambiente controlado são registros datados ali, não regras deste arquivo.

`CONTEXT.md` define o vocabulário canônico: use esses termos no código, nos testes e nos docs. A issue da tarefa define requisitos e critérios de aceite.

## Mapa do repositório

- `apps/api` (`@pulso/api`): backend Fastify, webhook do WhatsApp, worker comercial (`src/sales/`) e rotas do painel.
- `apps/eve-agent` (`@pulso/eve-agent`): agente Eve do Sales Brain (instruções e canal).
- `apps/web` (`@pulso/web`): painel administrativo (React + Vite).
- `packages/database` (`@pulso/database`): schema, migrations numeradas em `migrations/` e acesso ao PostgreSQL.
- `e2e/`: cenários Playwright do painel.
- `landing/`: site institucional estático.
- `ops/`: systemd, Cloudflare/cloudflared e backup do servidor.
- `scripts/`: release, migrations, backup/restore, smoke e evals.
- `docs/product/`: contratos do produto (Sales Engine, Close Engine, painel, acesso, privacidade, aprovação de orçamento).
- `docs/clients/<tenant>/`: Playbook, fontes e Client Evals de cada empresa.
- `docs/evals/` e `docs/engineering/`: cenários de qualidade e runbooks operacionais.

## Stack

- Canal: WhatsApp Business Platform / Cloud API oficial da Meta.
- Backend: Node 24–26, pnpm 11 (workspace `apps/*` e `packages/*`), servido numa VM OCI gratuita ARM64 e exposto por Cloudflare Tunnel.
- Banco: PostgreSQL multi-tenant no Neon; identidade administrativa pelo Neon Managed Better Auth.
- Mídia bruta: object storage privado compatível com S3 (Backblaze B2).
- IA: Eve em modo econômico, modelo via Vercel AI Gateway. O backend mantém a autoridade sobre Context Pack, Playbook, preço, pagamento e handoff.

## Regras de produto invioláveis

- isolamento absoluto entre tenants;
- autorização no backend para toda ação sensível;
- idempotência de webhooks e ações críticas;
- uma pendência em espera nunca cala a IA: só o assunto em espera fica com o dono, a IA nunca decide nem promete esse assunto e continua atendendo o resto;
- nenhuma Etapa silencia a IA;
- preço, desconto, prazo, disponibilidade e condição vêm só do Playbook ou do catálogo publicado;
- a IA repete o valor de um orçamento enviado pelo painel e, depois da coexistência, um preço que o dono escreveu no app naquela conversa; ela nunca cria um valor novo;
- comprovante sozinho não confirma pagamento;
- `Comprou` somente pelo botão **Confirmar pagamento**, com autorização no backend;
- a IA move a Etapa sozinha, pode marcar _Sem interesse_ e nunca marca _Comprou_;
- reativação outbound fica fora do MVP;
- retenção, auditoria e pedidos de privacidade seguem os documentos aprovados.

## Prova

- `pnpm lint`, `pnpm typecheck`, `pnpm test` e `pnpm format:check` passam em toda mudança. Testes de banco usam `TEST_DATABASE_URL` apontando para um PostgreSQL 18 local.
- Mudança observável no painel (login, painel, Meu Assistente, administração da plataforma) inclui o cenário Playwright correspondente em `e2e/`, rodando com `pnpm test:e2e`. Browsers: `pnpm exec playwright install chromium`.
- Mudança de runtime, modelo ou prompt do Sales Brain roda `pnpm evals` no mesmo comportamento de produção.
- O GitHub Actions não faz parte da prova. Antes do merge, rode `scripts/local-ci.sh <head>` no Git Bash, contra o PostgreSQL 18 local. O script replica o job `engineering` de `.github/workflows/preflight.yml`. Publique o resumo dele num comentário da PR.
- Rode um arquivo de teste só com `pnpm exec vitest run <arquivo>`, na raiz. Use bancos separados para `pnpm test` e `pnpm test:e2e`.
- Testes web moram em `apps/web/tests`.
- Numa worktree nova, rode `pnpm install` antes da primeira prova. Antes de cada commit, rode `pnpm exec prettier --write` nos arquivos alterados.
- Rode Python como `uv run --no-project python`: no Windows desta máquina, `python3` é o atalho quebrado da Microsoft Store.
- O lock de e2e é `scripts/e2e-lock.sh` (`acquire`/`release`/`status`): nunca apague o lock de outra run; lock travado se resolve com o Brian.
- Duas runs ao mesmo tempo usam `LOCAL_CI_DIR` e `LOCAL_CI_DB_PREFIX` próprios no `scripts/local-ci.sh`.
- As portas do Playwright são fixas (3001, 4010, 5173): o e2e sempre roda sob o lock.

## Autorização

Pedem autorização explícita do Brian: merge na `main`, force push, reescrita de histórico publicado, release ou deploy, migration em banco real, mensagem real de WhatsApp, mudança em conta Meta e limpeza destrutiva de branches ou worktrees. Issues com label `ready-for-human` são do Brian.

Repositório `brnprotagonist/Modelo-Chat-Bot`, commits em Conventional Commits. Segredos ficam fora do Git.

## Ritmo de uso

Todo trabalho de agente segue o ritmo das duas janelas de uso da assinatura Claude: a de 5 horas e a semanal. Rode o probe `uv run --no-project python C:/Users/Bryan/.claude/skills/orchestrator/scripts/usage.py` antes de começar e depois de cada etapa, sem pedir confirmação ao Brian. Obedeça ao veredito: `GO` segue; `SLOW` roda um filho por vez; `PAUSE`, `HALT` ou `STOP` não começa trabalho novo e retoma no `resume_at`. Ao pausar, informe o estado em uma linha. Sair do ritmo pede autorização explícita do Brian, válida só para a tarefa em que ele a deu.


## Marketing e vendas (Muse)

O contexto compartilhado de marketing e vendas fica no repositório
`brnprotagonist/pulso-marketing`, em `vendas/CONTEXTO-COMPARTILHADO.md`,
mantido pela Muse (agente pessoal de marketing e vendas do Brian).
Antes de mudar oferta, preço, posicionamento ou qualquer comportamento
que afete a venda, leia esse arquivo. Decisão de produto que afete a
venda deve ser registrada lá, com data, para a Muse não vender algo
que o produto não faz.
