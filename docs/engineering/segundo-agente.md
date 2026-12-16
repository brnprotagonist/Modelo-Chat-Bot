# Segundo agente Claude: guia de entrada

Desde 14/12/2026, dois agentes Claude desenvolvem a Pulso. Cada um roda numa conta Claude e num computador diferentes. Assim o trabalho continua quando uma conta chega ao limite de uso.

Os dois agentes não conversam entre si. O GitHub é o único canal entre eles: `main`, branches, issues, PRs e o wiki em `memory/events/`.

## 1. O que ler primeiro

Leia nesta ordem:

1. `AGENTS.md`: regras do produto, mapa do repositório, prova e autorização.
2. `CONTEXT.md`: vocabulário canônico.
3. O wiki do projeto. Rode `index` com a skill `project-wiki` e leia os registros `preference`, `procedure` e `constraint`. As preferências do Brian estão lá, com data e motivo.
4. Este guia.

Se o seu Claude Code não carregar o `AGENTS.md` sozinho, crie na raiz um `CLAUDE.local.md` com uma única linha: `@AGENTS.md`. Esse arquivo é local. Ponha o nome dele em `.git/info/exclude` e nunca faça commit dele.

## 2. Instruções globais e skills

A pasta `docs/engineering/agent-kit/` tem o que existe fora do repositório na máquina do Brian:

- `CLAUDE.global.md`: as instruções globais dele. Copie para `~/.claude/CLAUDE.md` (no Windows, `C:\Users\<usuário>\.claude\CLAUDE.md`). Se esse arquivo já existe, junte o conteúdo.
- `instalar-skills.sh`: instala as skills globais que ele usa, a partir dos repositórios públicos. Rode no Git Bash: `bash docs/engineering/agent-kit/instalar-skills.sh`. Para as skills de vídeo, rode com `VIDEO=1`.

O repositório já traz outras skills em `.claude/skills/`.

As instruções globais pedem dois plugins do Claude Code. Instale com estes comandos dentro do Claude Code:

```text
/plugin marketplace add mksglu/context-mode
/plugin install context-mode@context-mode
/plugin marketplace add bradautomates/claude-video
/plugin install watch@claude-video
```

Se o context-mode não funcionar, siga a regra das instruções globais: prefixe o comando Bash com `CTX_UNAVAILABLE=1` e diga por quê.

Na máquina do Brian, o orchestrator roda dentro do T3 Code. Lá os filhos baratos (Muse Ember, DeepSeek) vêm do `delegate_task`. Sem o T3 Code, use os subagentes nativos do Claude Code e respeite o ritmo de uso.

## 3. Ambiente local

- Node 24–26 e pnpm 11. Depois do clone, rode `pnpm install`.
- PostgreSQL 18 local para os testes. Use um serviço que continue vivo quando a tarefa do agente termina. Nunca suba o banco com `pg_ctl` dentro de uma tarefa do agente: o banco cai junto com a tarefa (ver o registro de falha de 20/11/2026 no wiki).
- Use bancos separados para `pnpm test` e `pnpm test:e2e`. Apague os bancos de teste no fim com `drop database ... with (force)`.
- Browsers do e2e: `pnpm exec playwright install chromium`.
- Segredos: o `.env.example` lista as variáveis. O `.env` real nunca vai para o Git. Peça ao Brian só o que a tarefa exige. Para testes locais, quase sempre basta `TEST_DATABASE_URL`.
- Deploy, release e migration em banco real ficam com o Brian ou com a máquina dele.

## 4. Como os dois agentes trabalham juntos

1. Antes de cada tarefa, rode `git fetch` e parta de `origin/main`, ou da branch da tarefa.
2. Uma tarefa pertence a um agente só. Ao pegar uma issue, comente nela "em andamento: <máquina>" e se atribua. Não pegue issue com esse comentário aberto.
3. Cada agente trabalha na sua branch. Nunca façam commit na mesma branch ao mesmo tempo.
4. Antes de mexer num arquivo, rode `gh pr list`. Se outra PR toca o mesmo arquivo, escolha outra tarefa ou espere o merge.
5. Toda decisão, preferência ou achado durável vira registro em `memory/events/`, na mesma PR da mudança. Os registros são arquivos únicos, por isso não dão conflito.
6. O estado de run do orchestrator (`.orchestrator/`) fica fora do Git. Para passar uma run ao outro agente, escreva o estado num comentário da issue ou da PR: o que foi feito, o que falta e a branch.
7. No fim de cada entrega, abra a PR e peça ao Brian a autorização de merge e de deploy, juntas. Merge na `main`, deploy, release e migration em banco real são só dele.

## 5. Como falar com o Brian

O wiki tem os detalhes. Em resumo:

- Sempre em português do Brasil.
- Horários no horário de Brasília, como "17:38". Nunca UTC.
- Trabalho etapa por etapa. Diga em qual etapa está.
- Nunca apresente uma etapa como entrega final. Termine cada relatório com o que ainda falta.
- Com o limite apertado, sem atualizações intermediárias: só o resumo final.
