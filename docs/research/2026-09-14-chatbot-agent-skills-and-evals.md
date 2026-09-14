# Pesquisa — Skills e ferramentas para melhorar o chatbot Pulso

Data: 14/09/2026

## Objetivo

Mapear skills e ferramentas confiáveis para usar com ChatGPT/Gatee e Codex no desenvolvimento do Pulso, priorizando qualidade de conversa, contexto, memória, evals, segurança, observabilidade e testes sem duplicar o Motor Comercial já existente.

## Contexto do Pulso considerado

O projeto já possui Vendedor Consultivo Adaptativo, Next Best Action, AICRA, respostas curtas, isolamento multi-tenant, handoff `AI_ACTIVE`/`HUMAN_ACTIVE`, Core Evals e Client Evals. Portanto, o maior ganho não virá de substituir o motor por outro framework de chatbot, e sim de melhorar disciplina de contexto, avaliação, regressão, segurança e observabilidade.

## Critério de segurança

Estrelas no GitHub são um sinal de adoção, **não uma garantia de segurança**. Para qualquer instalação:

1. preferir repositório oficial ou mantenedor reconhecido;
2. pin de commit/SHA em vez de instalar sempre `latest`;
3. revisar `SKILL.md`, scripts, hooks, manifests e comandos de instalação;
4. evitar instalador que execute scripts remotos sem revisão;
5. instalar primeiro no escopo do repositório, não globalmente;
6. não conceder secrets, shell irrestrito ou acesso de produção por padrão;
7. manter uma allowlist das skills aprovadas;
8. atualizar somente após revisar o diff entre o SHA atual e o novo.

## Repositórios de skills pesquisados

### 1. mattpocock/skills — ~261,9k stars

Fonte: GitHub `mattpocock/skills`.

Já é a base metodológica oficial do próprio `Modelo-Chat-Bot` e várias skills já existem no Gatee local.

Skills mais úteis para o Pulso:

- `research`: pesquisa em fontes primárias e grava resultado no repo;
- `tdd`: red-green-refactor para mudanças funcionais;
- `diagnosing-bugs`: diagnóstico disciplinado antes de correção;
- `code-review`: revisão por standards + spec;
- `domain-modeling`: mantém vocabulário canônico e reduz ambiguidade;
- `grill-with-docs`: fecha regras antes de implementação;
- `to-spec` / `to-tickets`: transforma decisões em trabalho vertical;
- `wayfinder`: útil apenas para esforços grandes;
- `wizard`: bom para onboarding Meta, secrets e passos humanos.

**Fit Pulso: 10/10.** Continuar usando. Não há motivo para substituir.

### 2. obra/superpowers — ~286,6k stars

Fonte: GitHub `obra/superpowers`.

Conjunto de práticas para desenvolvimento com agentes: brainstorming, TDD, debugging, planos, revisão e verificação antes de concluir.

**Fit Pulso: 7/10.** Muito bom, porém há forte sobreposição com Matt Pocock + regras do repo. Recomenda-se usar seletivamente no Codex, não duplicar todos os workflows dentro do projeto.

### 3. anthropics/skills — ~176,3k stars

Fonte: GitHub `anthropics/skills`.

Implementação pública de Agent Skills da Anthropic e referência útil de estrutura de skills. O README reforça que cada skill é autocontida em pasta com `SKILL.md` e que deve ser testada antes de uso crítico.

**Fit Pulso: 6/10.** Excelente como referência de formato e padrões; menos diretamente focado em chatbot comercial.

### 4. addyosmani/agent-skills — ~94,3k stars

Fonte: GitHub `addyosmani/agent-skills`.

Skills de engenharia orientadas a produção, compatíveis com Codex e outros agentes.

**Fit Pulso: 7/10.** Boa fonte complementar, sobretudo para qualidade de software e front-end, mas deve ser adotada skill por skill para evitar redundância.

### 5. muratcankoylan/Agent-Skills-for-Context-Engineering — ~18,0k stars

Fonte: GitHub `muratcankoylan/Agent-Skills-for-Context-Engineering`.

É o pacote mais diretamente alinhado aos problemas de um chatbot/agent em produção. Oferece skills específicas para contexto, memória, ferramentas e evals e documenta instalação em `.codex/skills/` ou `.agents/skills/`.

Skills recomendadas para o Pulso:

- `context-fundamentals` — anatomia e orçamento de contexto;
- `context-degradation` — detecta lost-in-middle, poisoning, distraction e clash;
- `context-compression` — compactação de histórico longo;
- `context-optimization` — melhora uso de tokens e precisão de retrieval;
- `memory-systems` — desenho de memória curta/longa e semântica de atualização;
- `tool-design` — contratos de ferramentas e erros acionáveis;
- `evaluation` — regressões, rubricas e quality gates;
- `advanced-evaluation` — LLM-as-a-Judge, comparação pairwise e mitigação de viés;
- `harness-engineering` — loops, métricas bloqueadas, logs, rollback e human approval;
- `project-development` — encaixe modelo/tarefa, pipeline e custo.

**Fit Pulso: 10/10.** É a melhor adição nova encontrada.

Não recomendo instalar inicialmente: `multi-agent-patterns`, `hosted-agents`, `self-improvement-loops`, `bdi-mental-states` e `latent-briefing`, porque o MVP explicitamente evita multiagentes complexos e auto-modificação e não há necessidade demonstrada.

## Ferramentas de avaliação/segurança que valem integrar depois

Estas não são apenas skills textuais; executam software e por isso exigem auditoria adicional.

### Promptfoo — ~25,1k stars

Repo: `promptfoo/promptfoo`.

Testes de prompts, agentes e RAG, comparação de modelos, CI/CD e red teaming. É especialmente útil para transformar Core Evals/Client Evals do Pulso em uma regressão automatizada contra prompt injection, jailbreaks, respostas inventadas e mudanças de modelo.

**Fit Pulso: 10/10. Prioridade alta.**

### Langfuse — ~34,6k stars

Repo: `langfuse/langfuse`.

Observabilidade, tracing, avaliação, prompt management e self-hosting. Há também `langfuse/skills`, porém o valor principal está na plataforma de observabilidade.

**Fit Pulso: 9/10.** Muito útil quando o volume real crescer e precisarmos diagnosticar custo/latência/qualidade por turno. Não precisa ser instalado antes do piloto se já houver logging suficiente.

### OpenAI Evals — ~19,4k stars

Repo: `openai/evals`.

Framework oficial para avaliação de LLMs e sistemas LLM.

**Fit Pulso: 8/10.** Fonte confiável e útil, mas Promptfoo tende a ser mais direto para CI, comparação de providers e red teaming do produto.

### DeepEval — ~18,3k stars

Repo: `confident-ai/deepeval`.

Framework de avaliação de LLMs com métricas próprias e suporte a testes.

**Fit Pulso: 8/10.** Bom concorrente ao Promptfoo. Não instalar os dois de início; escolher um para evitar duplicação.

### Ragas — ~15,7k stars

Repo: `vibrantlabsai/ragas`.

Foco em avaliação de sistemas RAG e groundedness.

**Fit Pulso: 7/10 agora; 9/10 quando a base de conhecimento crescer.** Hoje o Pulso usa Playbook/Context Pack; ficará mais importante à medida que retrieval e documentos aumentarem.

### NVIDIA garak — ~9,2k stars

Repo: `NVIDIA/garak`.

Scanner de vulnerabilidades para LLMs, com foco em segurança e ataques adversariais.

**Fit Pulso: 8/10.** Excelente como teste periódico de segurança, não como dependência runtime.

### Guardrails AI — ~7,4k stars

Repo: `guardrails-ai/guardrails`.

Validação e guardrails para saídas de LLM.

**Fit Pulso: 6/10.** O projeto já possui regras e validações próprias no backend; adicionar uma camada inteira agora pode aumentar complexidade. Preferir validações determinísticas locais + evals antes de adotar o framework.

### Arize Phoenix — ~11,5k stars

Repo: `Arize-ai/phoenix`.

Observabilidade e avaliação open source.

**Fit Pulso: 8/10.** Boa alternativa ao Langfuse. Escolher um, não ambos.

## Ranking recomendado para o Pulso

### Tier A — instalar/adotar primeiro

1. `muratcankoylan/context-degradation`
2. `muratcankoylan/context-compression`
3. `muratcankoylan/context-optimization`
4. `muratcankoylan/memory-systems`
5. `muratcankoylan/tool-design`
6. `muratcankoylan/evaluation`
7. `muratcankoylan/advanced-evaluation`
8. `muratcankoylan/harness-engineering`
9. manter as skills Matt Pocock já adotadas pelo repositório

### Tier B — integrar ao projeto após auditoria de código

1. Promptfoo como harness de regressão/red-team
2. Langfuse **ou** Arize Phoenix para observabilidade
3. garak para security scans periódicos
4. Ragas quando retrieval/RAG aumentar

### Tier C — não instalar agora

- Dify: muito grande e duplicaria nossa arquitetura;
- frameworks multi-agent: fora do MVP e aumentariam superfície de falha;
- self-improvement loops: risco desnecessário para um bot comercial que precisa de comportamento controlável;
- memória externa autônoma complexa: o Pulso já possui modelo de contato/oportunidade/fatos/inferências e isolamento multi-tenant;
- Guardrails AI completo: só adotar se uma lacuna concreta justificar.

## Plano de adoção seguro sugerido

### Fase 1 — somente skills declarativas

Copiar para o repositório, após revisão manual, apenas os diretórios selecionados do pacote Context Engineering em `.codex/skills/` e/ou `.agents/skills/`, fixando a origem e o commit SHA em um manifesto de dependências de skills.

Nenhum script externo deve rodar automaticamente durante essa fase.

### Fase 2 — criar skills Pulso específicas

Em vez de depender eternamente de skills genéricas, criar skills próprias como:

- `pulso-conversation-review`: avalia uma conversa contra SALES-ENGINE, Playbook e regras de handoff;
- `pulso-eval-authoring`: transforma bugs reais em Core/Client Evals;
- `pulso-prompt-regression`: compara uma mudança de prompt/modelo contra o baseline;
- `pulso-context-audit`: verifica repetição, contexto inútil, vazamento entre oportunidades/tenants e perda de fatos;
- `pulso-whatsapp-smoke`: conduz o smoke Meta -> Motor -> outbound -> orçamento/pagamento/handoff.

Essas skills teriam maior valor de longo prazo que instalar dezenas de skills genéricas.

### Fase 3 — Promptfoo isolado

Rodar primeiro local/CI com dataset não sensível. Só depois conectar aos evals reais do projeto. Não fornecer secrets de produção ao harness.

### Fase 4 — observabilidade

Quando o bot estiver em piloto com tráfego suficiente, escolher **Langfuse ou Phoenix** a partir de um spike comparando implantação, custo, privacidade, retenção, OpenTelemetry e esforço operacional.

## Conclusão

A melhor combinação para o Pulso não é “instalar o maior número de skills”. É:

1. manter Matt Pocock como disciplina de engenharia;
2. adicionar as skills de Context Engineering focadas em contexto, memória e avaliação;
3. criar skills próprias do Pulso em cima das regras já aprovadas;
4. usar Promptfoo para regressão e red-team;
5. adicionar uma única plataforma de observabilidade quando o piloto justificar.

Isso melhora a qualidade do vendedor virtual sem trocar a arquitetura oficial, sem criar multiagentes desnecessários e sem aumentar a superfície de supply-chain mais do que o necessário.

## Resultado da auditoria e instalação — 14/09/2026

A segunda rodada encontrou skills oficiais que tornam a adoção mais segura e específica:

- Promptfoo mantém um pacote oficial com `promptfoo-evals`, `promptfoo-provider-setup`, `promptfoo-redteam-setup` e `promptfoo-redteam-run` no próprio repositório.
- DeepEval mantém skills oficiais `deepeval`, `deepeval-tracing` e `deepeval-otel`.
- Langfuse mantém uma skill oficial própria para tracing, datasets, experimentos e evals.
- Strix já estava instalado no ambiente e o repositório `usestrix/strix` tinha cerca de 62 mil estrelas na checagem desta rodada; o pacote cobre AppSec, API Security, OWASP e pentest.
- Addy Osmani oferece `security-and-hardening` e `observability-and-instrumentation`, que complementam o workflow atual sem exigir troca de arquitetura.

### Decisão de instalação

Foram vendorizados, com commit fixado e licença preservada, os pacotes completos de Context Engineering, Promptfoo, Matt Pocock, Strix, Addy Osmani, Langfuse, DeepEval e Superpowers em `third_party/agent-skills/`.

A ativação foi intencionalmente menor que o catálogo baixado:

- Context Engineering: núcleo de contexto/memória/evals ativo; extras de multiagente, hosted agents e self-improvement permanecem disponíveis, mas inativos.
- Promptfoo: pacote de skills completo ativo.
- Matt Pocock: skills estáveis de engenharia/produtividade ativas.
- Strix: skills de segurança ativas.
- Addy Osmani: apenas segurança e observabilidade ativas.
- Langfuse: skill oficial ativa.
- DeepEval: vendorizado, inativo por padrão para evitar dois frameworks de eval concorrendo pela mesma tarefa.
- Superpowers: vendorizado, inativo no projeto por sobreposição com Matt Pocock; permanece disponível no ambiente via plugin quando apropriado.

### Achado de segurança relevante

O pacote Context Engineering é majoritariamente documentação e exemplos, porém `hosted-agents` inclui script capaz de executar `npm install` dentro de sandbox. Isso não indica comportamento malicioso, mas confirma que a política correta é separar pacote **baixado** de skill **ativa** e revisar qualquer script antes de executá-lo.

Os SHAs exatos desta rodada estão em `third_party/agent-skills/SOURCES.tsv`.
