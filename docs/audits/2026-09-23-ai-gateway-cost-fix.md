# Correção — limite de custo do AI Gateway por turno

Data: 23/09/2026
Issue: #180

## Objetivo

Remover a multiplicação de inferências introduzida pelo runtime agentic Eve sem perder as regras de conversa, segurança comercial e decisão estruturada que já estavam validadas para a Pulso.

A auditoria anterior registrou 71 requests do AI Gateway para 17 cenários do eval Eve + DeepSeek, média aproximada de 4,18 inferências por cenário. O runtime direto anterior faz uma única geração estruturada por turno normal de texto.

## Mudança

### 1. Runtime direto é o padrão seguro de custo

O backend continua usando o modelo configurado em `AI_GATEWAY_MODEL`, inclusive `deepseek/deepseek-v4.1-flash`, mas usa o adapter direto de `responses.parse` por padrão.

`SALES_AGENT_RUNTIME=eve` sozinho não ativa mais o runtime agentic. Eve exige também:

```text
ALLOW_AGENTIC_SALES_RUNTIME=1
```

Sem esse opt-in explícito, mesmo um ambiente antigo ainda configurado com `SALES_AGENT_RUNTIME=eve` inicia no modo direto de uma chamada.

### 2. Uma geração por turno normal

`acceptSalesDecision` não regenera mais uma decisão por falha de schema ou estilo.

- schema/safety inválido: rejeita sem segunda chamada;
- estilo comum corrigível: reparo local determinístico, sem IA;
- estilo que continua fora dos guardrails: rejeita sem segunda chamada;
- resposta válida: segue normalmente.

Os reparos locais cobrem casos como jargão interno/corporativo, pontuação inadequada, bolhas que podem ser reorganizadas com segurança e handoff que volta a vender o produto.

### 3. Humanização portada para o caminho direto

As regras mais recentes que estavam explícitas no Eve também estão no Context Pack e nas instruções do adapter direto:

- pergunta aberta no começo da descoberta;
- sem menu precoce de diagnósticos/opções;
- emoji leve e contextual;
- saudação simples e calorosa;
- duas perguntas somente quando formam o mesmo passo de descoberta;
- regras atuais de retorno, memória, orçamento, garantia, pagamento e handoff permanecem no Motor/Context Pack.

### 4. Evals pagos bloqueados por padrão

Os runners que chamam modelos reais agora encerram antes de usar o Gateway, a menos que o operador defina explicitamente:

```text
ALLOW_BILLABLE_EVALS=1
```

Isso vale para:

- `scripts/run-robinson-model-evals.ts`;
- `scripts/compare-sales-models.ts`.

## Perfil de custo esperado

Para um turno normal de texto:

- antes com Eve observado no eval: ~4,18 requests de geração por cenário em média;
- depois desta correção: no máximo 1 request de geração do Sales Brain;
- redução estrutural de requests de geração nesse padrão: cerca de **76%**.

Mídia continua podendo usar uma etapa própria de interpretação/transcrição; isso é separado da única geração comercial do turno.

O valor exato em dólares depende do tamanho do Context Pack e da tarifa/provider do modelo. Não foi executado um novo benchmark pago durante esta correção para não consumir mais o saldo do usuário.

## Validação sem gasto de IA

Executado com sucesso após a implementação:

- `pnpm typecheck`;
- `pnpm lint`;
- `pnpm format:check`;
- `pnpm preflight`;
- `pnpm test`;
- `git diff --check`.

Resultado da suíte local: **96 testes passaram**, 114 foram ignorados por dependerem de banco/ambiente externo; nenhuma falha.

Também foi validado que os dois runners pagos falham imediatamente sem `ALLOW_BILLABLE_EVALS=1`.

## Rollout

Esta mudança ainda não altera `docs/CURRENT-STATE.md` porque o estado operacional só deve ser atualizado depois de merge/deploy autorizado e validado no Railway.
