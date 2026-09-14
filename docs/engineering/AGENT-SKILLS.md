# Agent Skills — política do Pulso

Status: ativo desde 14/09/2026.

## Objetivo

Usar skills externas para melhorar desenvolvimento e avaliação do Pulso sem permitir que pacotes de terceiros mudem a arquitetura, o escopo do MVP ou as regras de segurança do produto.

As regras de `AGENTS.md`, `CONTEXT.md`, Product Definition Gate e specs do Pulso sempre têm precedência sobre qualquer skill externa.

## Fonte e atualização

A fonte auditável é `third_party/agent-skills/`.

`third_party/agent-skills/SOURCES.tsv` contém o repositório e o commit exato usado. Nunca atualizar por `latest`, `main` ou instalador remoto sem antes:

1. comparar o SHA vendorizado com o novo SHA;
2. revisar mudanças em `SKILL.md`, scripts, hooks, manifests e dependências;
3. confirmar licença/proveniência;
4. rodar validações locais;
5. atualizar `SOURCES.tsv` no mesmo commit.

## Skills ativas

O conjunto ativo do projeto fica em `.agents/skills/`.

### Context Engineering

Ativas por padrão:

- `context-fundamentals`;
- `context-degradation`;
- `context-compression`;
- `context-optimization`;
- `memory-systems`;
- `tool-design`;
- `evaluation`;
- `advanced-evaluation`;
- `harness-engineering`;
- `project-development`.

O restante do pacote fica vendorizado, mas inativo. Em especial, `multi-agent-patterns`, `hosted-agents`, `self-improvement-loops`, `latent-briefing` e `bdi-mental-states` não devem expandir o escopo do MVP por ativação acidental.

### Promptfoo

Pacote oficial completo ativo:

- `promptfoo-provider-setup`;
- `promptfoo-evals`;
- `promptfoo-redteam-setup`;
- `promptfoo-redteam-run`.

Usar para regressão de prompts/agente e red team. Começar com dados sintéticos/redigidos; não enviar secrets ou dados de produção para providers/graders sem autorização explícita e revisão do destino.

### Matt Pocock

Skills estáveis de `engineering/` e `productivity/` ativas. Continuam sendo o workflow de engenharia principal do projeto, conforme `docs/WORKFLOW.md`.

### Strix

Pacote de segurança ativo para revisão AppSec, API/OWASP e pentest. Testes ativos devem respeitar autorização e escopo; preferir staging e contas sintéticas.

### Addy Osmani

Somente:

- `security-and-hardening`;
- `observability-and-instrumentation`.

O restante fica vendorizado para consulta futura porque há sobreposição com Matt Pocock/Ponytail.

### Langfuse

A skill oficial `langfuse` fica ativa, mas isso não autoriza instalar/deployar Langfuse em produção. A decisão de plataforma de observabilidade continua sendo de produto/arquitetura.

## Pacotes disponíveis, mas não ativos

- DeepEval: disponível para comparação/migração; Promptfoo é o default atual para evals externos.
- Superpowers: disponível para consulta; não substituir o workflow Matt Pocock sem decisão explícita.
- Skills extras de Context Engineering e Addy Osmani: ativar somente quando uma necessidade concreta justificar.

## Regra de segurança

Skills são instruções e, em alguns casos, incluem scripts. Presença no repositório não é autorização para executar script, instalar dependência, abrir rede, ler secret ou tocar produção.

Para qualquer script externo:

1. leia o arquivo antes;
2. identifique filesystem, rede, subprocessos e installs;
3. execute com menor privilégio e menor escopo possíveis;
4. não passe secrets de produção por padrão;
5. registre resultado relevante no repositório.

## Prioridade para o chatbot

Quando o objetivo for melhorar a qualidade do Pulso, a ordem preferida é:

1. `evaluation` / `advanced-evaluation` para definir o que é bom;
2. `promptfoo-evals` para tornar isso regressão executável;
3. `context-degradation`, `context-compression` e `context-optimization` para reduzir perda de contexto/custo;
4. `memory-systems` para revisar memória de Contato/Oportunidade/fatos/inferências;
5. `promptfoo-redteam-*` + Strix para segurança;
6. `observability-and-instrumentation` e, quando necessário, `langfuse` para diagnóstico em produção.
