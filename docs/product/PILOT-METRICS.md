# Métricas do piloto

Status: **APROVADO PARA O PRIMEIRO MVP EM 22/08/2026**

## Princípio

> **Medir resultado comercial e qualidade do agente separadamente. Conversão nunca compensa uma falha crítica.**

O piloto não terá dezenas de KPIs nem uma meta percentual inventada antes de existir baseline real.

## Métrica principal

### `QUOTE_TO_WON_RATE`

```text
quantidade de oportunidades WON
────────────────────────────────
quantidade de orçamentos apresentados
```

Como `WON` exige pagamento confirmado no primeiro MVP, essa é a principal medida de transformação de proposta em venda concluída.

## Métricas comerciais auxiliares

### `CONVERSATION_TO_QUOTE_RATE`

```text
orçamentos apresentados / oportunidades comerciais iniciadas
```

Mede a capacidade do bot de transformar interesse em uma oportunidade pronta para receber proposta.

### `MEDIAN_TIME_TO_QUOTE_READY`

Tempo mediano entre o início da oportunidade e o momento em que todos os dados necessários para solicitar orçamento foram coletados.

O tempo de resposta do ADM ao orçamento deve ser medido separadamente quando necessário, para não atribuir atraso humano ao bot.

### `HUMAN_TOUCHES_BEFORE_WON`

Quantidade de intervenções humanas antes da venda.

Devem ser diferenciadas:

- intervenções esperadas pelo modelo, como informar preço ou confirmar Pix;
- intervenções inesperadas causadas por falha ou incapacidade da IA.

### `LOST_REASON_DISTRIBUTION`

Distribuição dos motivos de perda já definidos pelo Sales Brain, como preço, timing, concorrente, confiança, falta de orçamento, falta de fit, ausência de resposta e outros.

## Falhas críticas

Alvo: **zero**.

Uma versão não é considerada melhor se aumentar conversão e introduzir qualquer uma destas falhas:

- preço ou desconto inventado;
- pagamento confirmado sem fonte autorizada;
- dado exposto entre tenants;
- promessa proibida de prazo, garantia ou serviço;
- IA respondendo durante `HUMAN_ACTIVE`;
- campanha enviada sem confirmação do ADM;
- fonte proibida/expirada usada para ação comercial crítica.

## Métricas de diagnóstico

Registrar sem meta arbitrária inicial:

- `KNOWLEDGE_GAP_RATE`;
- `UNEXPECTED_HANDOFF_RATE`;
- `REPEATED_QUESTION_RATE`;
- `MEDIA_UNDERSTANDING_FAILURE_RATE`;
- latência de resposta;
- custo de IA/Meta por oportunidade;
- `COST_PER_WON`.

## Scorecard do piloto

```text
COMERCIAL
1. Quote → WON
2. Conversation → Quote
3. Tempo até Quote Ready
4. Human Touches Before WON
5. Motivos de perda

QUALIDADE
6. Falhas críticas
7. Knowledge gaps
8. Handoffs inesperados
9. Perguntas repetidas

CUSTO
10. Custo por WON
```

O sistema registra os dez indicadores. O painel do ADM, definido posteriormente, pode exibir apenas os que ajudam o proprietário a tomar decisões.

## Como estabelecer baseline

### Fase 1: Sales Dojo

- Core Sales Evals;
- Client Evals;
- nenhuma falha crítica conhecida antes do piloto real.

### Fase 2: primeiras conversas reais

- registrar métricas desde o primeiro dia;
- revisar manualmente com atenção as primeiras 50–100 saídas/conversas relevantes;
- converter falhas reais em evals;
- nenhuma mudança automática do agente em produção.

### Fase 3: comparação

Depois de volume suficiente:

- comparar `QUOTE_TO_WON_RATE`;
- comparar `HUMAN_TOUCHES_BEFORE_WON`;
- verificar falhas críticas;
- acompanhar `COST_PER_WON`;
- comparar versões somente com contexto de volume e período.

Se não houver baseline histórico confiável, o primeiro período do próprio piloto cria o baseline.

## O que não faremos

- não prometer "+20% de vendas" antes de medir;
- não usar score único para esconder falhas;
- não usar número de mensagens como sucesso;
- não otimizar por tempo de conversa se isso prejudicar qualidade;
- não transformar toda ação do bot em KPI do painel.
