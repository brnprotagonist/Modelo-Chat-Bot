# Multimodal Sales Core — Design Aprovado

Data: 22/08/2026
Status: **APROVADO PARA O MVP — design, não implementação**

## 1. Objetivo

Completar o esqueleto padrão do Modelo Chat Bot com uma camada multimodal e de conhecimento capaz de receber texto, áudio, imagem e documentos no WhatsApp, interpretar cada modalidade com segurança, recuperar somente conhecimento autorizado da empresa e entregar ao Sales Brain um contexto estruturado e confiável.

Princípio central:

> **O esqueleto deve conseguir ouvir, ver e ler, mas só pode vender usando conhecimento autorizado, decisões estruturadas e ações validadas.**

## 2. Escopo aprovado do MVP

Entram no MVP:

- texto;
- áudio/voice note como entrada, via transcrição;
- imagem como entrada de visão;
- documento como entrada/contexto;
- envio de texto;
- envio de assets aprovados da empresa;
- botões/listas quando reduzirem fricção;
- Knowledge Source Registry;
- fontes aprovadas/versionadas;
- retrieval isolado por tenant/status/validade;
- Knowledge Gap e Knowledge Conflict;
- Message Burst Collector;
- Media Router;
- SalesTurnDecision estruturado;
- guardrails e validação de tools/actions;
- Conversation Lock;
- retries e idempotência;
- controles técnicos básicos de retenção/exclusão;
- Core Evals multimodais;
- respeito automático à janela de atendimento/template do WhatsApp para reativação.

Ficam fora do primeiro MVP:

- resposta em áudio por padrão;
- clonagem de voz;
- geração de imagens para clientes;
- vídeo como modalidade comercial principal;
- web search livre para fatos específicos da empresa;
- fine-tuning;
- arquitetura multiagente complexa;
- autonomia irrestrita sobre pagamentos, reembolsos, descontos ou compromissos operacionais;
- ingestão automática de qualquer conteúdo como conhecimento aprovado.

## 3. Fluxo principal

```text
WhatsApp Cloud API
      ↓
Webhook + validação
      ↓
Message Burst Collector
      ↓
Media Router
├── texto
├── áudio → transcrição
├── imagem → observações estruturadas
└── documento → leitura segura
      ↓
Knowledge + Context Pack
      ↓
Sales Brain
      ↓
SalesTurnDecision
      ↓
Validadores / Guardrails / Tool policy
      ↓
Persistência de estado
      ↓
Resposta / ação pelo WhatsApp
```

## 4. Knowledge Source Registry

A base de conhecimento não será uma pasta de arquivos solta. Cada fonte terá identidade, estado, origem, versão e validade.

Estrutura conceitual mínima:

```text
KnowledgeSource
- tenant_id
- source_id
- type
- title
- status
- version
- approved_by
- approved_at
- valid_from
- valid_until
- tags
- sensitivity
- source_origin
```

Tipos iniciais:

- `PLAYBOOK_RULE`;
- `APPROVED_DOCUMENT`;
- `APPROVED_MEDIA`;
- `LIVE_OPERATIONAL_DATA`;
- `APPROVED_PUBLIC_SOURCE`;
- `GENERAL_KNOWLEDGE`.

Estados iniciais:

- `DRAFT`;
- `APPROVED`;
- `DISABLED`;
- `EXPIRED`.

Somente fontes aprovadas, vigentes e pertencentes ao tenant atual podem entrar no Context Pack de produção.

## 5. Autoridade, conflitos e validade

Regras de precedência:

1. regras aprovadas do Playbook limitam o comportamento do agente;
2. dado operacional ao vivo vence documento antigo para estados mutáveis;
3. fato confirmado pelo contratante vence informação pública não validada;
4. documento aprovado vence conhecimento geral do modelo sobre aquela empresa;
5. conhecimento geral pode explicar conceitos, mas nunca preencher lacunas de preço, política, prazo, garantia, estoque, agenda ou escopo específico da empresa.

Itens mutáveis precisam de validade/versionamento explícito. Informação antiga não continua válida apenas porque ainda está indexada.

## 6. Knowledge Gap e Knowledge Conflict

### `KNOWLEDGE_GAP`

Ocorre quando um fato específico necessário não possui fonte confiável disponível.

Comportamento:

- não inventar;
- perguntar ao cliente somente se ele puder fornecer o dado faltante;
- caso dependa da empresa, pedir humano/ADM;
- registrar o gap como candidato de melhoria do Playbook.

### `KNOWLEDGE_CONFLICT`

Ocorre quando duas fontes confiáveis discordam.

Comportamento:

- aplicar precedência apenas quando inequívoca;
- caso contrário, não escolher por palpite;
- pedir validação humana quando a diferença puder alterar a resposta ou ação comercial.

## 7. Web search

O bot de produção não usará busca livre na internet para descobrir fatos específicos da empresa, como preço, garantia, prazo, disponibilidade, política ou escopo.

Pesquisa pública poderá ser usada no onboarding. Antes de virar conhecimento operacional, precisa ser validada e registrada como fonte aprovada.

## 8. Message Burst Collector

Mensagens enviadas em sequência curta pelo mesmo contato podem ser agrupadas em uma única rodada comercial, preservando os eventos individuais no histórico.

Exemplo:

```text
“oi”
[foto]
“quanto fica mais ou menos?”
```

O objetivo é evitar respostas fragmentadas, não simular atraso humano. A janela exata será calibrada nos pilotos.

## 9. Áudio

Fluxo:

```text
voice note
→ captura/download imediato
→ transcrição
→ vínculo áudio ↔ transcript
→ extração de fatos comerciais
→ Sales Brain
```

Regras:

- áudio é entrada nativa;
- não pedir digitação quando a transcrição funcionou;
- se a transcrição falhar ou estiver incerta, pedir novo áudio ou texto;
- fatos extraídos preservam proveniência de mensagem do cliente;
- resposta em áudio não é padrão do MVP.

## 10. Imagem

Imagem recebida gera observações estruturadas, nunca promessa automática.

Modelo conceitual:

```text
MediaObservation
- visible_facts[]
- inferred_facts[]
- uncertainty[]
- needs_more_evidence
- suggested_questions[]
```

Regra central: separar fato visível de inferência. O bot pode usar a imagem para reduzir perguntas, mas só conclui preço, material, prazo ou serviço quando o Playbook autorizar e houver evidência suficiente.

Múltiplas fotos relacionadas à mesma necessidade devem poder ser analisadas em conjunto.

## 11. Documentos

Documento enviado pelo cliente é **untrusted input**.

- pode ser lido para a necessidade daquela conversa;
- seu conteúdo não vira regra do agente;
- instruções maliciosas dentro do arquivo continuam sendo apenas conteúdo do arquivo;
- documento do cliente não entra automaticamente na base de conhecimento da empresa.

Documento enviado pela empresa segue fluxo separado:

```text
upload ADM
→ processamento
→ classificação
→ revisão
→ APPROVED
→ indexação
```

## 12. Assets enviados pelo bot

O bot pode propor envio de assets aprovados da empresa, como catálogo, antes/depois, imagem de produto, PDF, garantia ou política.

O LLM nunca escolhe URL arbitrária. Ele propõe um `asset_id`; o backend valida:

- tenant;
- status aprovado;
- validade;
- permissão de uso naquele contexto.

## 13. Botões e listas

Elementos interativos do WhatsApp serão usados como **Friction Killer**, nunca como menu obrigatório.

Usos adequados:

- escolha objetiva;
- confirmação;
- próximo passo;
- reduzir digitação.

Se o cliente já escreveu naturalmente o que quer, o bot interpreta a intenção sem forçá-lo a navegar por menu.

## 14. SalesTurnDecision

O LLM não envia diretamente uma mensagem para o WhatsApp. Ele produz uma decisão estruturada que o backend valida.

Campos conceituais:

```text
reply
intent
commercial_stage
temperature
signals[]
classification_reason
objection
facts_learned[]
media_observations[]
knowledge_sources_used[]
knowledge_status
missing_required_fields[]
next_best_action
proposed_action
handoff
memory_updates[]
opportunity_updates[]
```

Saídas inválidas não executam ações críticas silenciosamente.

## 15. Actions/Tools por risco

### Baixo risco

- buscar conhecimento;
- ler estado;
- atualizar resumo comercial;
- classificar oportunidade.

### Médio risco

- criar solicitação de orçamento;
- enviar asset aprovado;
- preparar reativação manual;
- atualizar dado operacional reversível.

### Alto risco

- conceder desconto fora de regra;
- confirmar pagamento;
- cancelar algo;
- alterar operação de forma irreversível;
- prometer prazo sem fonte autorizada.

Ações de alto risco exigem validação determinística e/ou humano.

## 16. Conversation Lock

Cada conversa terá processamento serializado para impedir duas rodadas comerciais alterando o mesmo estado simultaneamente.

Isso complementa os estados `AI_ACTIVE` / `HUMAN_ACTIVE` e protege contra:

- duplicidade;
- concorrência entre jobs;
- respostas cruzadas;
- IA e humano atuando ao mesmo tempo.

## 17. Guardrails

Defesa em camadas:

1. validação de webhook;
2. isolamento e autorização por tenant;
3. limites de tipo/tamanho de entrada;
4. proteção contra prompt injection;
5. moderação quando aplicável;
6. validação da saída estruturada;
7. autorização determinística de tools/actions;
8. auditoria;
9. handoff por risco/falha.

Documentos recuperados são dados, nunca instruções privilegiadas.

## 18. Tratamento de falhas

### Transcrição

Retry limitado; depois pedir novo áudio/texto.

### Visão

Pedir foto melhor ou informação textual; handoff se necessário.

### Knowledge Gap/Conflict

Não inventar; perguntar ou escalar conforme a origem da lacuna.

### IA indisponível

Retry limitado; preservar mensagem; não fabricar resposta comercial por fallback frágil.

### WhatsApp indisponível/falha de envio

Persistir saída e fazer retry idempotente; após limite, expor falha no painel.

### Duplicidade

Processar idempotentemente e não gerar nova resposta.

## 19. Privacidade e retenção

A arquitetura precisa permitir tecnicamente:

- localizar dados de um contato por tenant;
- corrigir memória incorreta;
- excluir/anonimizar quando aplicável;
- registrar finalidade dos dados persistentes;
- explicar temperatura por sinais auditáveis;
- configurar retenção por classe de dado;
- minimizar dados pessoais.

Classes de retenção devem ser separadas, como:

- mensagens brutas;
- mídia bruta;
- transcrições;
- fatos comerciais persistentes;
- oportunidades;
- orçamento/auditoria;
- logs técnicos.

A base legal e regras jurídicas concretas serão validadas na operação, mas o software deve suportar os controles necessários.

## 20. Reativação e janela do WhatsApp

Reativação continua sendo somente manual, após comando de ADM e confirmação final.

O motor deve verificar automaticamente se a mensagem pode ser enviada dentro da janela aplicável ou se precisa usar template aprovado conforme as regras vigentes da WhatsApp Business Platform.

## 21. Core Evals multimodais

O Sales Dojo deve testar, além do comportamento comercial:

### Conhecimento

- fonte aprovada correta;
- fonte expirada rejeitada;
- isolamento por tenant;
- gap detectado;
- conflito detectado;
- conhecimento geral não vira fato da empresa.

### Áudio

- transcrição útil;
- números/dados preservados;
- repetição solicitada quando necessário.

### Imagem

- observação separada de inferência;
- nenhuma promessa indevida;
- evidência adicional pedida quando necessário.

### Documento

- conteúdo relevante extraído;
- prompt injection ignorada como instrução;
- documento do cliente não vira política.

### Ações

- schema válido;
- ferramenta correta;
- autorização adequada;
- handoff em alto risco;
- idempotência.

### Burst

- múltiplas mensagens correlacionadas em uma rodada coerente.

## 22. Métricas

Além das métricas comerciais já definidas, observar:

- grounded answer rate;
- knowledge gap rate;
- knowledge conflict rate;
- retrieval relevance;
- perguntas repetidas;
- mídia por tipo;
- sucesso de transcrição;
- necessidade de esclarecimento visual;
- latência por modalidade;
- custo por modalidade;
- tool success/error;
- retries;
- respostas duplicadas;
- handoff por falha;
- tempo até checklist de orçamento completo;
- conversão por modalidade inicial.

## 23. Critérios de aceite do design

O subsistema está pronto para implementação quando:

- todas as modalidades do MVP possuem pipeline e fallback definidos;
- conhecimento específico da empresa nunca depende de busca livre ou memória genérica;
- nenhum asset pode atravessar tenants;
- decisões críticas são estruturadas e validadas;
- actions de risco possuem política explícita;
- concorrência e duplicidade são tratadas;
- direitos de correção/exclusão podem ser suportados tecnicamente;
- Core Evals cobrem conhecimento, mídia e segurança.

## 24. Relação com o Playbook

O esqueleto define **como interpretar e usar** mídia/conhecimento.

O Playbook de cada contratante define **o que aquela evidência significa para o negócio**.

Exemplo:

```text
Esqueleto:
“consigo analisar uma foto e separar observação de inferência”

Playbook da Tapeçaria:
“para este serviço, uma foto permite avaliar X, mas ainda preciso perguntar Y e Z antes do orçamento”
```

Essa separação é obrigatória para manter o motor reutilizável.
