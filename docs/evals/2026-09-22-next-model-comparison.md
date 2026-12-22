# Próxima comparação de modelo da Pulso

> **Histórico:** este plano de comparação foi executado/superado. A configuração atual está no registro do wiki PM-20261110-45d7971a; o modelo vigente desde 22/12/2026 é `deepseek/deepseek-v4.1-flash-1214`; novos benchmarks devem usar o runtime vigente e uma Issue atual.

Data: 22/09/2026
Status: aguardando conclusão e validação do hardening recomendado pelo GPT-6-Astra.

## Escopo

A próxima comparação de modelo da Pulso terá somente:

- baseline: `openai/gpt-5.6-luna`;
- candidato: `deepseek/deepseek-v4.1-flash`.

Nenhuma chamada paga de comparação foi executada nesta etapa.

## Regras para o próximo teste

- usar o mesmo Motor, Playbook, Context Pack e instruções nas duas configurações;
- registrar separadamente a saída bruta do modelo e a decisão aceita pelo runtime;
- fazer a comparação atravessar `acceptSalesDecision`, incluindo o reparo de estilo limitado;
- registrar modelo, commit, Playbook e revisão das instruções em cada execução;
- medir aderência ao schema, guardrails, reparos, latência e custo;
- incluir conversas com múltiplos turnos, objeção, orçamento, handoff, memória e mídia;
- não alterar produção com base em uma amostra pequena.
