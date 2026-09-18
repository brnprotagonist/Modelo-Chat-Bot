# Eve, Hermes e alternativas para o runtime da Pulso

Data: 18/09/2026

## Pergunta

A Pulso está usando Eve? O framework de agente influencia o comportamento percebido no WhatsApp? Vale testar Hermes ou outra alternativa?

## Estado atual confirmado no repositório

A Pulso não usa Eve no runtime atual.

O caminho de decisão comercial atual é próprio do projeto:

- `apps/api/src/sales/openai.ts` chama a OpenAI Responses API pelo Vercel AI Gateway;
- `AI_GATEWAY_MODEL` tem default `openai/gpt-5.6-luna`;
- o comportamento comercial é composto pelo Motor, system prompt, Context Pack, Playbook e guardrails determinísticos do worker;
- o repositório não contém integração funcional com Eve ou Hermes.

Portanto, uma percepção de resposta seca, longa, pouco natural ou comercialmente fraca não pode ser atribuída ao Eve no runtime atual.

## O que um framework de agente influencia

Um framework de agente organiza o loop em volta do modelo. Dependendo do framework, ele pode fornecer:

- ferramentas e tool calling;
- memória e persistência de sessão;
- execução durável e retomada;
- handoff humano;
- subagentes;
- schedules/cron;
- tracing, evals e observabilidade;
- integração com canais.

Ele não substitui o modelo nem determina sozinho o tom de voz. A qualidade textual continua dependendo principalmente do modelo, instruções, contexto recuperado, exemplos, Playbook, limites de saída e validações posteriores.

## Eve

Fonte oficial: https://github.com/vercel/eve

Eve é um framework da Vercel, filesystem-first, para agentes duráveis. O agente é organizado em arquivos para `instructions`, `tools`, `skills`, `channels`, `subagents` e `schedules`. O framework oferece sessões duráveis e checkpoints de execução.

Pontos relevantes para a Pulso:

- TypeScript e ecossistema Vercel combinam com parte da stack atual;
- estrutura explícita e inspecionável;
- execução durável pode ajudar em tarefas longas;
- atualmente está em preview/beta, com APIs e comportamento sujeitos a mudança.

Para o MVP atual da Pulso, migrar apenas para obter uma camada de agente adicionaria complexidade sem evidência de que resolveria os problemas percebidos de conversa.

## Hermes Agent

Fontes oficiais:

- https://github.com/NousResearch/hermes-agent
- https://hermes-agent.nousresearch.com/docs/

Hermes é um runtime de agente mais completo e autônomo. Traz memória persistente, busca de sessões, ferramentas, skills, delegação para subagentes, cron e gateways para vários canais, inclusive WhatsApp.

Pontos relevantes para a Pulso:

- útil para assistentes pessoais ou agentes operacionais muito autônomos;
- forte em memória cross-session e ferramentas;
- permite trocar provedores/modelos com facilidade;
- seu modelo de memória auto-gerenciada e skills autoevolutivas conflita com decisões atuais da Pulso, que exigem regras comerciais versionadas, tenant isolation, memória limitada e mudanças aprovadas por evals antes de produção;
- substituir a integração oficial Meta/WhatsApp da Pulso pelo gateway do Hermes criaria uma segunda camada de canal e estado que o MVP não precisa.

Conclusão: Hermes é interessante para protótipo isolado, mas uma migração direta do runtime comercial atual aumentaria superfície de segurança e governança.

## OpenAI Agents SDK

Fonte oficial: https://openai.github.io/openai-agents-js/

O SDK fornece primitives pequenas para agentes, tools, handoffs, guardrails, sessions, human-in-the-loop e tracing. É próximo da integração OpenAI já usada pelo projeto.

Para a Pulso, seria uma alternativa de menor atrito caso surja necessidade real de handoffs agentic, tools mais ricas ou tracing nativo. Ainda assim, o runtime próprio atual já cobre a parte central do MVP, então a adoção deve depender de uma lacuna mensurável.

## LangGraph

Fonte oficial: https://langchain-ai.github.io/langgraph/reference/

LangGraph é uma camada de orquestração de baixo nível para agentes stateful e long-running, com execução durável, persistência, memória e human-in-the-loop.

É adequado quando há fluxos complexos, altamente customizados e mistos entre lógica determinística e etapas agentic. Para o fluxo comercial atual da Pulso, provavelmente seria mais infraestrutura do que o necessário.

## Mastra

Fonte oficial: https://mastra.ai/ai-agent-framework

Mastra é um framework TypeScript com agentes, workflows, memória, tools, MCP, tracing e evals. Tem suporte explícito a workflows determinísticos e human-in-the-loop.

Entre frameworks externos completos, é conceitualmente mais próximo da necessidade de um SaaS TypeScript controlado do que um agente pessoal autoevolutivo. Mesmo assim, migrar a Pulso antes de demonstrar uma limitação do runtime atual violaria a regra de menor solução correta do projeto.

## Ordem recomendada de teste

Antes de trocar framework, testar o que efetivamente altera a conversa:

1. manter o runtime atual;
2. rodar o mesmo conjunto de conversas com modelos diferentes;
3. avaliar naturalidade, concisão, aderência ao Playbook, conversão e falhas críticas;
4. ajustar prompt/contexto somente com evidência dos evals;
5. testar um framework alternativo apenas se aparecer uma necessidade de runtime que o código atual não atende.

Candidatos de framework para spike isolado, se necessário:

- OpenAI Agents SDK, menor distância da arquitetura atual;
- Mastra, se workflows, tracing e evals integrados se tornarem necessários;
- Eve, se sessões duráveis e authoring filesystem-first forem prioridade e o preview amadurecer;
- Hermes, apenas como laboratório separado para autonomia, memória e ferramentas, não como substituição direta do Motor comercial sem nova análise de segurança e governança.

## Implicação imediata

Se a reclamação atual é "o bot não está conversando bem", a próxima experiência correta não é migrar para Hermes. É fazer um A/B controlado de modelo + prompt usando o mesmo Context Pack e os mesmos guardrails, porque isso isola a variável que mais afeta a resposta percebida pelo cliente.
