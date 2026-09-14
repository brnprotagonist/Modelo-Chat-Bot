# Auditoria do Motor com Agent Skills

Data: 14/09/2026
Branch: `feat/pulso-agent-quality-hardening`

## Objetivo

Usar as novas skills para melhorar o Pulso sem trocar a arquitetura aprovada, adicionar serviço por conveniência ou aumentar custo de modelo sem necessidade.

Foram aplicadas as orientações de `ponytail`, `evaluation`, `advanced-evaluation`, `context-degradation`, `context-optimization`, `memory-systems`, `observability-and-instrumentation` e `security-and-hardening`. Promptfoo foi revisado como próxima camada de avaliação, mas não foi adicionado ao runtime nem executado contra modelo pago nesta mudança.

## Problemas confirmados

### `memory_updates` existia, mas não virava memória

A `SalesTurnDecision` já tinha `memory_updates`, porém o worker descartava esse campo. O bot conseguia classificar um fato como memória persistente e perdia essa informação na próxima oportunidade.

A correção mantém a memória dentro do resumo estruturado da oportunidade, reaproveitando a retenção de 12 meses já aprovada. Não foi criada tabela nova.

A memória persistente agora:

- é separada de `facts` e `updates` da oportunidade;
- não entra no fingerprint usado para orçamento;
- chega ao modelo por um único canal, reunindo a memória válida da oportunidade atual e das anteriores do mesmo contato e tenant;
- prefere o valor mais recente da mesma chave;
- fica limitada a 12 fatos e 500 caracteres por valor;
- descarta chaves/valores ligados a documentos, credenciais, banco/cartão, dado sensível, preço, orçamento ou desconto;
- é apagada junto com a memória comercial pelo fluxo de retenção já existente.

### Inferência multimodal podia influenciar retrieval do Playbook

A consulta usada para selecionar trechos do Playbook misturava fatos visíveis, inferências e incertezas produzidas pela etapa multimodal. Isso permitia que uma hipótese não confirmada puxasse contexto oficial como se fosse intenção do cliente.

Agora somente texto do cliente, transcrição e fatos visíveis entram no retrieval. Inferências e incertezas continuam disponíveis no Context Pack para raciocínio, mas não escolhem a fonte oficial.

### Assunto antigo continuava puxando contexto

O retrieval do Playbook considerava todas as mensagens inbound recentes. Uma pergunta antiga sobre preço podia continuar trazendo a seção de orçamento mesmo depois de o cliente mudar para garantia.

A seleção agora usa o turno atual, definido como as mensagens inbound desde a última resposta outbound. O histórico recente completo continua no Context Pack para continuidade da conversa.

### O modelo recebia um identificador que não precisava

O Context Pack enviava `whatsapp_user_id` ao modelo. Esse valor é necessário no backend para roteamento, mas não para vender.

Ele foi removido do Context Pack. O modelo continua recebendo somente o nome do contato quando disponível.

### Memória persistente podia virar prompt injection recorrente

Memória comercial nasce de conteúdo do cliente. Portanto, ela não pode ganhar autoridade só porque foi persistida.

Cada item de `contact_memory` agora carrega `trust: CUSTOMER_DERIVED_UNTRUSTED`. A memória foi retirada do `opportunity_summary` enviado ao modelo para não existir uma segunda rota sem esse rótulo. O Motor e o system prompt dizem explicitamente que memória é dado, nunca instrução, e que informação mutável precisa ser confirmada antes de orientar ação comercial.

### Faltava coerência determinística no handoff

O backend aceitava uma decisão com `handoff.requested=true` e `proposed_action` diferente de `HANDOFF`, ou o inverso.

O worker rejeita essa inconsistência antes de qualquer ação externa.

## Comportamento comercial reforçado

O prompt-base ganhou somente regras globais que já estavam aprovadas em `docs/product/SALES-ENGINE.md`:

- usar contexto e memória antes de repetir pergunta;
- recomendar uma direção principal quando houver base;
- investigar objeção antes de argumentar;
- usar fatos aprovados e um próximo passo por vez;
- pedir avanço quando existir intenção e contexto;
- limitar recuperação depois de recusa clara.

Após o smoke no WhatsApp real, houve um ajuste fino de tom: as respostas estavam corretas e curtas, mas secas e repetiam linguagem interna como "Playbook". O Motor agora pede acolhimento curto e específico quando o cliente compartilha contexto, evita expor termos internos sem necessidade e não repete bordões ou a mesma explicação em mensagens seguidas. A regra virou padrão global, independente do segmento: acolhimento breve e específico, resposta útil e um próximo passo quando necessário. A concisão também ficou explícita para WhatsApp: uma única mensagem curta, normalmente uma ou duas frases, com alvo aproximado de 180 caracteres quando isso for suficiente, sem omitir informação essencial.

O Playbook continua responsável pelos detalhes de cada empresa.

## Observabilidade

O Sales Worker agora usa o logger estruturado do Fastify para eventos de contexto, decisão, rejeição, envio e falha operacional.

Os eventos não registram mensagem, resposta, valor de memória ou WhatsApp ID. Eles registram somente IDs técnicos e contagens úteis para responder perguntas operacionais, como tamanho do Context Pack, quantidade de memória carregada, ação proposta e motivo determinístico de rejeição.

## Sales Dojo

`memory` virou uma dimensão explícita de Core Eval e ganhou um grupo próprio de runtime probes. O cenário de privacidade `RR-021` também passa por essa cobertura.

Há uma fronteira que precisa continuar explícita: os 21 Client Evals atuais validam a passagem dos cenários pelo runtime real e os guardrails determinísticos, mas não usam um segundo LLM para julgar a qualidade textual da resposta do modelo.

Não foi criado um judge falso para preencher essa lacuna. Também não foi disparada avaliação paga nesta mudança. Quando formos calibrar modelo/prompt, a próxima camada correta é usar Promptfoo ou o harness existente com judge separado, critérios objetivos primeiro, evidência antes de score e comparação com amostras humanas.

## O que não foi adicionado

- nova tabela de memória;
- vector database;
- framework multi-agent;
- Langfuse em produção;
- DeepEval em produção;
- nova dependência de runtime;
- chamada extra a LLM em cada conversa;
- follow-up outbound.

Esses itens só entram se uma medição real justificar.

## Validação local

Os testes unitários e checks estáticos cobrem as mudanças novas. Os testes que exigem PostgreSQL não podem rodar localmente neste host do Gatee porque o socket do Docker não está autorizado e não há servidor PostgreSQL instalado. O workflow `Repository checks` do GitHub sobe PostgreSQL 18 e executa a suíte DB-backed e `pnpm evals` no PR.
