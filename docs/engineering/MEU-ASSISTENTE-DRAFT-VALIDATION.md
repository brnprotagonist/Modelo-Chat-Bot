# Validação local da issue #247 — 20/10/2026

Base: `origin/main` em `2667a53`. Branch: `feat/meu-assistente-draft-247`. Desenvolvimento e revisão via Gate, com subagentes GPT-6.1 SOL. Nenhum merge, deploy, migration no Neon ou ativação de flag em produção.

## Resultado da funcionalidade

- **26/26 testes focados passaram**: validação de nome/enum/objetivo e campos inesperados; sessão; persistência; OWNER/MEMBER; isolamento de tenant; revisões concorrentes na criação e atualização; RLS com papel `NOBYPASSRLS` atravessando o método real de gravação; auditoria; flag desligada; tenant suspenso; Playbook publicado preservado.
- **12/12 testes Playwright passaram**, sem retries: edição e sugestões; nova sessão; conflito entre abas sem perda do texto; erro de validação; limites de tamanho; falha de rede; retry; gravação pendente; suporte; MEMBER; troca de empresa; resposta atrasada da sessão anterior; navegação mobile sem overflow.
- Typecheck de API, banco e web, ESLint, Prettier dos fontes alterados, preflight e build web passaram. O build/typecheck da Eve também foi executado com sucesso; não houve mudança no agente.
- Revisão independente em dois eixos: segurança/spec e standards/UI. O problema de `FOR SHARE` com RLS foi reproduzido e corrigido sem ampliar permissões de membership/tenant. A validação deixou de ignorar uma frase inteira por começar com negação; as variantes encontradas na revisão possuem regressões.

## Pendências que impedem declarar todos os checks verdes

- A execução global intermediária teve 232 testes aprovados e 27 falhas, além de 2 ignorados. Duas falhas eram os novos casos de validação durante a correção; ambos estão verdes na execução focada final. As demais falhas atingem cenários antigos do motor/comercial. Não se presume que todas sejam preexistentes: o cenário `turns a blocking knowledge conflict into one human pending instead of trusting the customer document` foi reproduzido com o mesmo timeout nos fontes intactos de `main`, com alias do banco apontando para a fonte de `main` e banco separado.
- O runner de Core/Client Evals não executou suas sondas neste Windows: `spawnSync pnpm ENOENT`. Os 27 cenários do relatório aparecem como não reportados; isso não é evidência de regressão do motor, nem permite afirmar que os evals passaram.
- `pnpm audit --prod --audit-level high` encontrou 34 alertas: 13 altos, 14 moderados e 7 baixos. `package.json` e `pnpm-lock.yaml` permanecem idênticos à base; a entrega não adiciona dependências. A auditoria da árvore existente precisa de tratamento separado antes de promover o PR para integração.
- O check global de formatação foi afetado pela conversão CRLF do checkout e pelos relatórios locais gerados. O checkout dos arquivos não modificados foi normalizado sem sobrescrever a funcionalidade, e os fontes alterados passaram no check próprio. A CI Linux é a referência para a execução global limpa.

Os testes usaram exclusivamente PostgreSQL 18.4 descartável em loopback, auth fake e bancos separados para integração, E2E, evals e comparação com a base. Os logs e JSONs detalhados ficam em `test-results/` local, ignorado pelo Git. O PR deve permanecer em rascunho enquanto os checks globais e a auditoria não estiverem resolvidos.
