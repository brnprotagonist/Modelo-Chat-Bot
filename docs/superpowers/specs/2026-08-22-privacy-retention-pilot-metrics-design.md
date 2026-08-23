# Privacy, retention and pilot metrics design

Data: 22/08/2026
Status: **APROVADO PARA O MVP — design, não implementação**

## Objetivo

Aplicar a política Lean Privacy + Outcome Metrics ao Modelo Chat Bot sem criar um módulo jurídico, BI ou data warehouse no primeiro MVP.

## Fronteiras

O desenho possui três responsabilidades:

1. Lifecycle de dados: retenção e exclusão por classe.
2. Privacy Request: correção/exclusão com decisão humana.
3. Pilot Measurement: eventos mínimos para calcular conversão, trabalho humano, falhas e custo.

## Lifecycle por classe

```text
Raw Media
→ expira 30 dias após encerramento da oportunidade

Messages / Transcripts
→ expiram 90 dias após encerramento da oportunidade

Commercial Memory
→ expira/anonimiza após 12 meses sem atividade

Technical Logs
→ expiram em 30 dias

Critical Audit
→ expira em 12 meses, salvo obrigação superior

Security Incident Record
→ segue prazo regulatório aplicável
```

A implementação deve usar expiração baseada em datas/eventos persistidos. Não deve depender de leitura manual de conversas para descobrir o que apagar.

## Privacy Request

Evento conceitual:

```text
PrivacyRequest
- tenant_id
- request_id
- contact_id
- type: ACCESS | CORRECTION | DELETION
- status
- requested_at
- resolved_at
- resolved_by
- resolution_summary
```

A execução de exclusão deve respeitar isolamento por tenant e registros que precisem continuar preservados por obrigação aplicável.

## Eventos mínimos para métricas

O produto deve conseguir reconstruir as métricas a partir de eventos/estados já necessários ao negócio, evitando um subsistema paralelo de analytics.

Eventos relevantes incluem:

- oportunidade criada;
- orçamento apresentado;
- oportunidade `WON`;
- oportunidade `LOST` + motivo;
- checklist de orçamento completado;
- intervenção humana;
- handoff inesperado;
- falha crítica detectada por eval/auditoria;
- knowledge gap;
- pergunta repetida detectada;
- custo de IA/Meta associado à oportunidade quando disponível.

## Não criar no MVP

- data warehouse separado;
- pipeline ETL dedicado;
- consent management platform própria;
- portal de titular;
- dashboard BI complexo;
- score agregado de "saúde do bot";
- retenção customizável por dezenas de classes no painel.

## Critérios de aceite

- nenhuma mídia bruta depende de retenção indefinida;
- memória comercial é separada de conversa bruta;
- cada exclusão pode ser limitada ao tenant correto;
- ações críticas ficam auditáveis;
- `QUOTE_TO_WON_RATE` pode ser calculado sem leitura de texto da conversa;
- intervenções humanas esperadas e inesperadas podem ser distinguidas;
- falhas críticas não são diluídas em média de performance;
- nenhuma meta percentual artificial é necessária para iniciar o piloto.
