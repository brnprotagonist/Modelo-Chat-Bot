# Auditoria de consenso do repositório — 22/09/2026

Issue: #156.

## Resumo

O repositório não está com uma dependência principal "sobrando" que explique a qualidade ruim do bot. O problema mais grave é **drift de documentação e contexto**: snapshots de fases diferentes permaneciam fáceis de encontrar e alguns afirmavam exatamente o oposto do estado atual.

Exemplos encontrados:

- README dizia que Luna/OpenAI era a arquitetura atual;
- `WORKFLOW.md` ainda dizia que provedores pagos estavam adiados e worker deveria permanecer desligado;
- PR #130 dizia que a Pulso não usava Eve, mesmo depois do deploy do Eve;
- documentos de pesquisa e audits datados não tinham um índice deixando claro que eram históricos;
- o arquivo `DECISOES-PENDENTES.md` já era, na prática, um documento de decisões vigentes.

Isso aumenta a chance de uma tarefa nova reaproveitar uma decisão velha e "corrigir" o produto para trás.

## Inventário

### Código

A árvore principal tem cerca de 31,5 mil linhas em TypeScript/JavaScript/CSS/HTML fora de dependências e artefatos gerados.

Arquivos grandes que merecem refatoração futura, mas não devem ser quebrados só por tamanho:

- `apps/web/src/app.tsx`: ~2,5 mil linhas;
- `packages/database/src/index.ts`: ~1,8 mil linhas;
- `packages/database/src/sales.ts`: ~1,2 mil linhas;
- `apps/api/src/app.ts`: ~1,2 mil linhas.

Nenhum deles foi refatorado nesta issue porque a reclamação atual é qualidade/consenso, e uma divisão estrutural agora aumentaria o escopo sem melhorar o atendimento.

### Dependências

Foram conferidas as dependências principais de root, API, web, Eve e database. Não apareceu uma remoção segura e relevante:

- `eve` é usado pelo agent e pelo client da API;
- `openai` ainda é usado por mídia/transcrição e pelo runtime legado de rollback;
- `zod`, Fastify, Neon Auth, AWS S3 client, React/Vite e `pg` têm imports reais;
- `ai` é dependência do runtime Eve.

Decisão: não remover dependência apenas para "parecer mais limpo".

### Scripts

Os scripts de lint, typecheck, testes, evals, release, backup e onboarding têm uso documentado. `compare:models` e os runners Robinson são ferramentas de avaliação sob demanda; não ficam no caminho da produção e continuam úteis.

Decisão: manter.

### Documentação

Foram encontrados 70+ arquivos em `docs/`, incluindo pesquisas, audits, planos, specs antigas e documentos atuais. Apagar tudo tiraria rastreabilidade. A correção escolhida é estrutural:

- criar `docs/CURRENT-STATE.md` como snapshot canônico;
- marcar `research/`, `audits/`, `plans/` e `superpowers/` como histórico/evidência;
- encurtar o README e apontar uma ordem única de leitura;
- renomear `DECISOES-PENDENTES.md` para `PRODUCT-DECISIONS.md`;
- remover afirmações operacionais antigas do Workflow.

### Artefatos mortos

`docs/Landing page para chatbot WhatsApp.zip` era um arquivo binário versionado sem referência no código/docs. A landing atual já existe em fonte dentro de `landing/`.

Ação: remover o ZIP.

### Pull requests abertos

Quatro PRs de documentação estavam abertos apesar de terem sido superados:

- #130 — dizia que Pulso não usava Eve;
- #140 — snapshot antigo do rollout DeepSeek;
- #144 — plano Robinson anterior à implementação;
- #146 — registro controlado anterior a rollouts/audits posteriores.

Ação: fechados como `superseded`, mantendo todo o histórico no GitHub.

### Issues abertas

Mantidas:

- #156 — reset/humanização atual;
- #143 — ativação do tenant/número real da Robinson;
- #80 — gate humano para piloto real;
- #134–#138 — dívidas de engenharia ainda válidas.

A issue #132 é um tracker antigo originado de revisão Astra. Ela não vira prioridade automática. As subtarefas ainda válidas continuam independentes; Astra só volta a ser usado mediante pedido explícito.

### Pesquisas e evidências que estavam fora da main

A auditoria também abriu as branches não incorporadas e verificou o conteúdo único, em vez de assumir que tudo antigo era lixo.

Três registros diretamente relevantes para a qualidade de conversa foram recuperados para a árvore atual:

- `docs/research/2026-09-13-human-chatbot-conversation-design.md`: pesquisa com Google Conversation Design, Intercom, Zendesk, OpenAI, Meta, literatura acadêmica e NN/g. Ela já diagnosticava "Entendi + paráfrase + pitch + pergunta" como padrão robótico e propunha o contrato Human Conversation v1;
- `docs/audits/2026-09-14-global-warm-whatsapp-production.md`: evidência de que um tom global mais curto/simpático já havia sido publicado anteriormente;
- `docs/evals/2026-09-18-pulso-model-prompt-comparison.md` e o JSON correspondente: benchmark que mostrou que simplesmente adicionar mais uma instrução de humanização ao prompt podia gerar regressões. Essa evidência reforça a decisão atual de combinar instruções menores com evals observáveis e guardrails de estilo.

Outras branches não incorporadas foram inventariadas (landing, object storage, áudio, Meta onboarding, rollouts Demo/DeepSeek/Robinson, branding e audits). Elas permanecem no histórico porque misturam snapshots datados e mudanças já absorvidas por outras linhas de trabalho. Nenhuma foi mergeada em bloco durante #156.

### Worktrees/branches locais

Inventário encontrado:

- 58 worktrees;
- 41 apontam para commits já incorporados em `origin/main`;
- 17 possuem HEAD que não está contido em `origin/main`.

Isso é lixo operacional significativo, mas a remoção de worktrees/branches é destrutiva e pode apagar trabalho não relacionado. Nesta issue eles foram **inventariados, não removidos**. Uma limpeza posterior pode apagar primeiro os 41 já incorporados depois de autorização explícita e checagem de working tree.

## Falha de qualidade do bot

Os 12/12 evals Robinson executados com Eve antes do deploy validavam principalmente regras comerciais críticas: preço, desconto, parcelamento, garantia, pagamento, conhecimento e handoff.

Ao mesmo tempo, `PULSO-HUMAN-CONVERSATION-V1.json` já continha bons exemplos de calor humano, emoji leve e linguagem cotidiana, mas esse conjunto era validado apenas de forma estática por `conversationStyleWarnings`. Ele **não chamava o Eve/modelo de produção**.

Resultado: era possível passar em todos os gates e ainda mandar no WhatsApp uma resposta correta, porém fria e robótica.

Correção da issue #156: humanização passa a ser avaliada no runtime real da Robinson, com cenários específicos que falham por serviço despejado, coleta precoce, frieza, tom institucional ou ausência de acolhimento quando ele é necessário.

## Verificação estática adicional

Foi executado `knip` como segunda opinião depois da limpeza. Os únicos itens restantes são falsos positivos conhecidos do entrypoint/configuração do projeto:

- `.railway/railway.ts` é o entrypoint de IaC usado por `railway config plan/apply`;
- `apps/api/tests/fake-neon-auth-server.ts` é iniciado pelo `playwright.config.ts`;
- a devDependency `railway` fornece `railway/iac`, importado pelo arquivo de IaC.

Os exports internos apontados pelo primeiro passe foram reduzidos: helpers, constantes e aliases sem consumidores deixaram de fazer parte da API pública dos módulos. Nenhuma dependência funcional foi removida.

## Validação do comportamento humano

A humanização foi transformada em comportamento testável no runtime real, não apenas em exemplos estáticos. Foram adicionados cinco Client Evals críticos da Robinson:

- RR-022: saudação simples, curta e calorosa;
- RR-023: interesse em reforma sem checklist precoce;
- RR-024: apego à peça com acolhimento leve;
- RR-025: frustração com empatia antes do processo;
- RR-026: retorno de cliente conhecido sem reiniciar atendimento.

Também foram reforçados os detectores de estilo para apresentação institucional em saudação, catálogo despejado e coleta prematura de foto + medidas.

Depois do feedback de 23/09, o contrato de estilo foi refinado novamente: travessão é bloqueado na resposta ao cliente, bolha com vários pontos finais é rejeitada para reparo, o teto por bolha caiu para 140 caracteres e reação/explicação seguida de pergunta deve preferir duas bolhas curtas. O reparo de estilo deixou de forçar uma única mensagem em conversa normal; handoff continua em uma única mensagem curta.

A rodada real com Eve + `deepseek/deepseek-v4.1-flash` revalidou os cenários comerciais que tinham apresentado falso negativo/estilo e os cinco novos cenários. Resultado:

```text
8 passaram, 0 falharam, 8 avaliados
```

Evidência: `docs/evals/results/2026-09-22-robinson-eve-humanization-recheck-model-evals.{md,json}`.

A suíte local completa terminou inicialmente com `85 passed / 112 skipped`; os skips dependem do banco isolado não configurado neste host. `preflight`, `lint`, `typecheck`, formatação e `git diff --check` passaram.

### Refinamento de ritmo em 23/09

Após o feedback de que o texto ainda parecia escrito demais, o Motor passou a bloquear travessão, bolha com vários pontos finais e bolha acima de 140 caracteres. Reação/explicação seguida de pergunta agora prefere duas mensagens curtas. O reparo de estilo também deixou de forçar uma única bolha fora de handoff.

O primeiro replay completo dessa rodada expôs seis regressões/ambiguidades, registradas em `2026-09-23-robinson-eve-human-rhythm-model-evals.{md,json}`. Nenhuma foi escondida. As correções seguintes reforçaram desconto sem ecoar percentual, comprovante sem confirmação de pagamento, coerência dos campos de handoff, conflito de conhecimento e a contagem de pergunta principal que agora ignora o cumprimento fático `Tudo bem?`.

O recheck dos seis cenários passou em cinco; RR-011 ainda excedeu o limite de estilo. A garantia foi então ajustada para duas bolhas curtas, e o replay isolado final de RR-011 passou. Evidências:

- `2026-09-23-robinson-eve-human-rhythm-recheck-model-evals.{md,json}`: 5/6, com apenas RR-011 pendente;
- `2026-09-23-robinson-eve-human-rhythm-warranty-model-evals.{md,json}`: RR-011 PASS.

Combinadas com os 11 cenários que já passaram no replay completo anterior, as correções foram verificadas em todos os 17 cenários executados pelo modelo, preservando também os cinco cenários críticos puramente determinísticos no runner principal.

## Ponytail: o que cortar ou simplificar

- `delete:` ZIP antigo da landing. Reposição: fonte versionada em `landing/`.
- `delete:` PRs de documentação já superados como trabalho aberto. Reposição: histórico fechado + `CURRENT-STATE.md`.
- `shrink:` README deixou de ser catálogo de toda pesquisa e virou mapa curto para as fontes atuais.
- `shrink:` Workflow deixou de duplicar estado de produção e passou a apontar para `CURRENT-STATE.md`.
- `yagni:` nenhuma nova camada de memória, RAG, multiagente ou CRM é necessária para humanizar o bot.
- `keep:` runtime legado por enquanto. Ele é rollback operacional real, não abstração especulativa.
- `keep:` documentos históricos. A solução é reduzir sua autoridade, não destruir evidência.

Net seguro nesta rodada: 1 binário morto removido, 4 PRs obsoletos fechados e uma única fonte de estado atual criada. Nenhuma dependência foi removida sem prova de desuso.
