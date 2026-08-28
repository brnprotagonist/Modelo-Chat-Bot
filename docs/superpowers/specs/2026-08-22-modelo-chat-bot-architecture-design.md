# Modelo Chat Bot — Design de Arquitetura

> **Consolidação de arquitetura (28/08/2026):** este documento foi alinhado às decisões atuais do MVP. A fonte operacional de contas/deploy continua sendo `docs/SAAS-BOOTSTRAP.md`; o status do gate fica em `docs/PRODUCT-DEFINITION-GATE.md`.


Data: 22/08/2026  
Status: arquitetura-base consolidada para o MVP; implementação funcional bloqueada somente pelo Product Definition Gate.

## 1. Objetivo

Construir uma plataforma reutilizável de atendimento comercial via WhatsApp que responda rapidamente, mantenha contexto, utilize linguagem natural, esclareça dúvidas, conduza oportunidades de venda, classifique leads e permita transferência controlada para atendimento humano.

A arquitetura deve nascer preparada para múltiplas empresas, sem transformar o primeiro MVP em um SaaS completo. O primeiro piloto será uma única empresa real, executada sobre estruturas de dados e serviços já isolados por `business_id`.

## 2. Decisão arquitetural principal

A solução oficial será composta por:

- WhatsApp Business Platform / Cloud API da Meta como canal principal;
- backend próprio para webhooks, regras de negócio, segurança e integrações;
- OpenAI como provedor inicial de IA, começando por `gpt-5.6-luna`;
- PostgreSQL como banco principal, gerenciado pelo Neon;
- Neon Managed Better Auth para identidade administrativa;
- painel web próprio para proprietários e atendentes, publicado no Cloudflare Pages;
- backend/webhook compartilhado publicado no Railway;
- Cloudflare para Pages, DNS/TLS e R2 somente quando mídia/backups justificarem ativação;
- armazenamento e recuperação de conhecimento usando a solução mais simples que atenda o Playbook; busca vetorial não é requisito automático do MVP;
- arquitetura multiempresa desde o modelo de dados.

Princípio central: **a IA conversa; o backend controla**.

A IA nunca será a autoridade final para executar ações críticas. Ela produzirá respostas e decisões estruturadas; o backend validará permissões, estado da conversa, regras comerciais, limites e integridade antes de persistir ou executar ações.

## 3. Escopo do primeiro MVP

O MVP deve provar o ciclo comercial completo em uma empresa piloto.

Incluído:

1. receber mensagens do WhatsApp;
2. identificar empresa e contato;
3. persistir conversas e mensagens;
4. recuperar contexto recente e memória resumida;
5. consultar base de conhecimento da empresa;
6. gerar resposta humanizada;
7. detectar intenção e estágio comercial;
8. atualizar temperatura, sinais, motivo e Next Best Action da oportunidade;
9. decidir se a IA continua ou solicita atendimento humano;
10. enviar a resposta pelo WhatsApp;
11. exibir conversas, contatos e leads no painel;
12. permitir que um humano assuma e devolva uma conversa ao bot;
13. permitir configurar persona, regras comerciais e conhecimento da empresa;
14. registrar eventos relevantes para auditoria.

Fora do primeiro MVP:

- cobrança e assinatura SaaS;
- onboarding totalmente self-service;
- marketplace de integrações;
- automações de marketing em massa;
- campanhas complexas;
- aplicativo móvel nativo;
- analytics avançado de BI;
- múltiplos canais além do WhatsApp;
- customizações de código específicas por cliente.

Esses itens podem ser adicionados depois sem alterar as fronteiras principais definidas neste documento.

## 4. Visão dos componentes

```text
Cliente no WhatsApp
        |
        v
WhatsApp Cloud API
        |
        v
Webhook Gateway
        |
        v
Conversation Orchestrator
   |        |        |        |
   |        |        |        +--> Handoff Policy
   |        |        +-----------> Lead Qualification
   |        +--------------------> Knowledge Retrieval
   +-----------------------------> AI Response Engine
        |
        v
Outbound Message Service
        |
        v
WhatsApp Cloud API

Componentes compartilham:
- PostgreSQL / Neon
- contratos de domínio e validação
- armazenamento de mídia/objetos quando ativado
- auditoria e observabilidade

Processamento assíncrono durável pode ser introduzido quando a spec provar necessidade; nenhum Redis/fila externa é pré-requisito antes disso.

Painel Web <--> Backend API <--> PostgreSQL
```

## 5. Backend

O backend será responsável por toda lógica autoritativa do produto.

Responsabilidades:

- receber e validar webhooks;
- garantir idempotência de mensagens;
- resolver `business_id` e `contact_id`;
- controlar estado de conversa;
- montar contexto para IA;
- consultar conhecimento;
- validar saída estruturada da IA;
- consolidar temperatura, sinais, motivo e Next Best Action;
- decidir handoff;
- persistir eventos;
- persistir respostas pendentes antes do envio;
- enviar mensagens;
- expor API do painel;
- aplicar autorização e isolamento multiempresa.

O backend deve ser modular. Nenhum módulo de IA deve acessar diretamente integrações externas ou alterar estados críticos sem passar por serviços de domínio.

## 6. Módulos de domínio

### 6.1 Business

Gerencia cada empresa atendida pela plataforma.

Contém:

- identidade;
- configurações do bot;
- credenciais/integradores vinculados de forma segura;
- políticas comerciais;
- horários;
- regras de handoff;
- critérios adicionais de qualificação definidos pelo Playbook;
- recursos de conhecimento e catálogo.

### 6.2 Contacts

Representa a pessoa que conversa com a empresa.

Dados mínimos:

- identificador interno;
- `business_id`;
- identificador do WhatsApp;
- nome quando disponível;
- dados explicitamente coletados;
- consentimentos e preferências relevantes;
- timestamps de relacionamento.

### 6.3 Conversations

Agrupa a interação comercial entre empresa e contato.

Estados operacionais iniciais:

- `AI_ACTIVE` — bot autorizado a responder;
- `HUMAN_ACTIVE` — atendente humano assumiu;
- `CLOSED` — conversa considerada encerrada.

O estado operacional é independente do estágio comercial.

### 6.4 Messages

Registra entradas e saídas.

Cada mensagem deve guardar, quando aplicável:

- origem;
- direção;
- identificador externo;
- conteúdo normalizado;
- tipo de mídia/conteúdo;
- status de processamento;
- timestamps;
- metadados necessários para auditoria.

### 6.5 Knowledge

Mantém informações oficiais da empresa usadas para responder clientes.

Fontes previstas:

- FAQ;
- políticas;
- produtos;
- serviços;
- preços e condições;
- documentos internos permitidos;
- textos inseridos pelo administrador.

O mecanismo de recuperação deve priorizar precisão e rastreabilidade. A IA não deve inventar informações ausentes da base.

### 6.6 AI Orchestration

A camada de IA será dividida por responsabilidades lógicas, mesmo que inicialmente algumas sejam executadas pelo mesmo provedor/modelo.

Papéis:

- **Atendente:** formula resposta natural e contextual;
- **Vendedor:** identifica necessidade, oportunidade e próxima ação comercial;
- **Qualificador:** extrai sinais, propõe temperatura e justifica a classificação;
- **Supervisor:** avalia confiança, risco, ausência de informação e necessidade de handoff.

O MVP usa o provedor/modelo OpenAI aprovado nas decisões vigentes. Não construir roteamento multi-modelo nem abstração complexa de providers antes de existir uma segunda implementação real; apenas manter o ponto de chamada concentrado o suficiente para permitir substituição futura sem espalhar SDK pelo domínio.

### 6.7 Lead Qualification

Mantém o perfil comercial corrente do contato por empresa.

A qualificação do MVP será explicável e sem score numérico:

1. IA extrai sinais estruturados da conversa;
2. regras e contexto validam a interpretação;
3. temperatura atual é definida como `cold`, `warm` ou `hot`;
4. o motivo da classificação é registrado em linguagem auditável;
5. a Next Best Action é proposta separadamente;
6. toda mudança relevante é registrada no histórico.

Estrutura conceitual de saída:

```json
{
  "temperature": "hot",
  "purchase_intent": true,
  "confidence": 0.94,
  "main_interest": "Plano Profissional",
  "signals": [
    "pediu orçamento",
    "enviou os dados necessários",
    "perguntou forma de pagamento"
  ],
  "reason": "intenção clara de avançar",
  "next_best_action": "request_quote_approval"
}
```

A temperatura é dinâmica e representa a intenção atual. Não existe score `0–100` no MVP; ele só deve ser reconsiderado se pilotos reais provarem utilidade adicional.

### 6.8 Human Handoff

A transferência para humano deve ocorrer quando uma política de negócio indicar necessidade.

Gatilhos iniciais:

- cliente solicita atendimento humano;
- cliente demonstra intenção clara de fechamento e a empresa prefere intervenção humana;
- reclamação ou conflito sensível;
- informação necessária não está disponível;
- baixa confiança da IA;
- pedido exige autorização comercial;
- condição excepcional de preço, prazo ou contrato;
- regra específica da empresa.

Quando `HUMAN_ACTIVE`, a IA não envia respostas ao cliente.

A plataforma deve permitir devolver a conversa para `AI_ACTIVE` explicitamente.

#### Aprovação humana sem takeover completo

Uma autorização comercial não exige necessariamente que o humano assuma toda a conversa. Para serviços com preço não determinístico, o fluxo padrão é:

1. IA coleta o contexto mínimo definido no Playbook;
2. sistema cria uma Solicitação de Orçamento;
3. ADM informa valor/condições aprovadas;
4. IA apresenta a proposta e continua a venda.

O ADM também pode optar por assumir a conversa; somente nesse caso a conversa entra em `HUMAN_ACTIVE`. Estados do orçamento devem ser mantidos separados do estado operacional da conversa.

Ver `docs/product/QUOTE-APPROVAL.md`.

## 7. Estágio comercial

Separado da temperatura do lead, cada conversa pode manter um estágio comercial.

Estados iniciais:

- `DISCOVERY`;
- `QUALIFICATION`;
- `RECOMMENDATION`;
- `OBJECTION`;
- `CLOSING`;
- `WON`;
- `LOST`.

Exemplo: um lead pode estar `hot` e ainda estar em `OBJECTION`.

Essa separação evita reduzir todo o comportamento comercial a um único score.

## 8. Fluxo de uma mensagem recebida

1. Meta envia webhook.
2. Webhook Gateway valida requisição e normaliza payload.
3. Sistema verifica idempotência pelo identificador externo da mensagem.
4. Empresa é resolvida pela integração/número destinatário.
5. Contato é localizado ou criado.
6. Conversa ativa é localizada ou criada.
7. Mensagem é persistida antes do processamento de IA.
8. Estado operacional é verificado.
9. Se `HUMAN_ACTIVE`, mensagem fica disponível no painel sem resposta automática.
10. Se `AI_ACTIVE`, orquestrador carrega contexto recente, memória, perfil de lead e configurações.
11. Knowledge Retrieval recupera informações relevantes.
12. IA produz saída estruturada contendo resposta, intenção, sinais comerciais, confiança e ação sugerida.
13. Backend valida a saída.
14. Lead Qualification atualiza temperatura, sinais, motivo e Next Best Action.
15. Handoff Policy decide se a IA pode responder.
16. Resposta aprovada é persistida como pendente de envio.
17. Outbound Message Service envia ao WhatsApp.
18. Status de envio é atualizado.
19. Eventos e métricas são registrados.

## 9. Saída estruturada da IA

A IA não retornará apenas texto livre.

Formato conceitual:

```json
{
  "reply": "texto que será enviado ao cliente",
  "intent": "pricing_question",
  "sales_stage": "QUALIFICATION",
  "lead_signals": [],
  "purchase_intent": false,
  "confidence": 0.91,
  "recommended_action": "continue_ai",
  "handoff_reason": null,
  "knowledge_used": []
}
```

O schema real será validado no backend. Saídas inválidas não serão executadas silenciosamente.

## 10. Memória e contexto

Serão usados níveis distintos de contexto e memória, sempre isolados por empresa/tenant.

### 10.1 Janela recente

Mensagens mais recentes relevantes da conversa.

### 10.2 Resumo comercial da oportunidade

Resumo vivo da oportunidade atual, contendo somente o necessário para continuidade comercial, como interesse, preferências, restrições, objeções, orçamento relevante, temperatura, sinais e Next Best Action.

### 10.3 Perfil persistente do contato

Fatos que podem ser úteis em novas conversas, desde que apropriados e permitidos pelo produto.

### 10.4 Fato x inferência

Informações declaradas/confirmadas e inferências da IA devem ser armazenadas de forma distinguível. Uma inferência não pode virar fato silenciosamente.

### 10.5 Contato x oportunidade

Um contato pode possuir múltiplas oportunidades ao longo do tempo. O histórico de uma oportunidade encerrada não obriga a próxima conversa a reutilizar preço, escopo ou decisão antiga.

### 10.6 Histórico de orçamento

Orçamentos permanecem auditáveis como histórico. Valor antigo nunca é assumido como preço atual sem regra válida ou nova aprovação.

### 10.7 Minimização e isolamento

A memória não deve armazenar indiscriminadamente toda informação recebida. O produto seguirá minimização de dados, separará dados operacionais de conhecimento comercial persistente e nunca compartilhará memória comercial entre empresas diferentes.

### 10.8 Retorno espontâneo de contato

Reativação outbound está fora do primeiro MVP. Quando o próprio contato voltar a conversar, o motor pode usar a memória ainda válida para retomar contexto sem reaproveitar automaticamente preço, escopo ou autorização antiga.

## 11. Modelo de dados inicial

Tabelas principais:

### `businesses`

Representa empresas/tenants.

### `memberships`

Relaciona identidades autenticadas a empresas/tenants, distinguindo proprietário e integrantes e carregando as permissões granulares aprovadas em `docs/product/ACCESS-CONTROL.md`.

### `whatsapp_integrations`

Configuração da integração por empresa. Segredos não devem ser expostos ao frontend.

### `contacts`

Contatos pertencentes a uma empresa.

Restrição conceitual: unicidade do identificador do WhatsApp dentro de `business_id`, não globalmente.

### `conversations`

Estado operacional e estágio comercial.

### `messages`

Mensagens recebidas e enviadas.

### `conversation_memories`

Memória resumida controlada.

### `playbook_versions`

Versões publicadas e imutáveis do Playbook Comercial do tenant.

### `knowledge_sources`

Fontes de conhecimento autorizadas, com origem, versão/status e validade.

### `opportunity_qualification`

Temperatura, sinais, motivo e Next Best Action atuais da oportunidade, com histórico auditável quando necessário.

### Configuração comercial

Persona, regras, limites e critérios específicos pertencem ao Playbook publicado; o schema físico final será definido na spec pós-gate sem duplicar a mesma regra em tabelas paralelas.

### `human_handoffs`

Histórico de transferências humano/IA.

### `audit_events`

Eventos de auditoria de ações importantes.

## 12. Multiempresa e isolamento

Todo recurso de negócio deve pertencer explicitamente a um `business_id` ou ser alcançável por uma relação que determine o tenant sem ambiguidade.

Regras:

- nenhuma query de domínio deve depender apenas de IDs globais vindos do cliente;
- autorização deve validar associação do usuário à empresa;
- políticas de acesso no banco serão usadas como camada adicional quando suportado;
- documentos e embeddings não podem atravessar tenants;
- cache deve incluir o tenant na chave;
- logs não devem expor segredos ou dados desnecessários de outras empresas.

O primeiro piloto terá uma empresa, mas não poderá assumir `business_id` fixo no código.

## 13. Painel web

O painel inicial deve conter:

### Inbox

- lista de conversas;
- mensagens em tempo próximo do real;
- status IA/humano;
- botão para assumir conversa;
- botão para devolver ao bot;
- perfil resumido do contato.

### Oportunidades

- filtros por quente/morno/frio;
- estágio comercial;
- interesse principal;
- sinais e motivo que justificam a classificação;
- Next Best Action;
- pendências e prioridade operacional.

### Configurações

- equipe e permissões;
- integração WhatsApp;
- versão publicada do Playbook;
- fontes autorizadas;
- templates e política de retenção;
- estado das integrações.

O contrato visual e funcional detalhado fica em `docs/product/ADMIN-PANEL.md`.

## 14. Stack recomendada para o primeiro ciclo

A implementação deve privilegiar TypeScript ponta a ponta para reduzir custo cognitivo e compartilhar contratos.

Decisões já fechadas:

- **Linguagem:** TypeScript ponta a ponta onde aplicável;
- **Backend/webhook:** Railway;
- **Banco:** PostgreSQL gerenciado pelo Neon;
- **Autenticação administrativa:** Neon Managed Better Auth;
- **Frontend/painel:** Cloudflare Pages;
- **DNS/TLS:** Cloudflare;
- **Storage:** R2 somente quando a necessidade de mídia/backups justificar ativação;
- **Canal:** WhatsApp Business Platform / Cloud API oficial da Meta;
- **IA:** OpenAI como provedor inicial aprovado.

Framework HTTP, framework web, biblioteca de acesso ao banco e mecanismo exato de processamento assíncrono pertencem à spec pós-gate. Não pré-selecionar Redis, vector database, ORM ou framework apenas para “deixar preparado”.

## 15. Confiabilidade e processamento assíncrono

Webhooks devem responder rapidamente e transferir trabalho pesado para processamento assíncrono.

Requisitos:

- idempotência por evento/mensagem externa;
- retries controlados;
- estados explícitos de processamento;
- mensagens de saída persistidas antes do envio;
- capacidade de reprocessar eventos/mensagens com segurança;
- nenhuma resposta duplicada ao cliente em retries normais;
- tratamento de indisponibilidade temporária do provedor de IA ou WhatsApp.

## 16. Tratamento de erros

Classes iniciais:

### Erro de webhook inválido

Rejeitar sem processar.

### Mensagem duplicada

Reconhecer idempotentemente e não gerar nova resposta.

### Falha de IA

Não inventar fallback comercial. Registrar erro e, conforme política, tentar novamente ou enviar para triagem humana.

### Saída estruturada inválida

Falhar fechado: não executar ação crítica; retry limitado ou handoff.

### Conhecimento insuficiente

IA deve reconhecer ausência de informação e solicitar humano ou fazer pergunta de esclarecimento apropriada.

### Falha no envio ao WhatsApp

Persistir estado de falha e usar retry seguro.

### Falha do banco

Não confirmar processamento concluído até persistência consistente.

## 17. Segurança

Princípios obrigatórios:

- segredos apenas no servidor;
- rotação de credenciais suportada;
- validação de webhooks;
- autorização por tenant;
- mínimo privilégio para usuários do painel;
- sanitização e validação de entradas;
- proteção contra prompt injection vinda de mensagens e documentos;
- documentos recuperados são dados, não instruções privilegiadas;
- ações comerciais críticas exigem validação determinística;
- logs com minimização de PII;
- trilha de auditoria para handoff e alterações administrativas.

## 18. Privacidade e retenção

A plataforma deve ser desenhada para permitir:

- políticas de retenção por empresa;
- exclusão de contato e dados relacionados quando aplicável;
- exportação administrativa quando necessária;
- registro da finalidade de dados persistentes;
- minimização de dados pessoais;
- separação entre dados necessários à conversa e memória de longo prazo.

Requisitos jurídicos específicos de cada operação deverão ser validados separadamente; a arquitetura apenas garante que os controles técnicos necessários possam existir.

## 19. Observabilidade

Métricas mínimas:

- mensagens recebidas;
- mensagens respondidas pela IA;
- mensagens respondidas por humanos;
- latência do pipeline;
- falhas por integração;
- falhas do provedor de IA;
- handoffs;
- distribuição de leads;
- mudanças de temperatura e classificação;
- conversas marcadas `WON`/`LOST`.

Logs devem conter correlation IDs para seguir uma mensagem por todo o pipeline sem depender de conteúdo sensível.

## 20. Testes

### Unitários

Cobrir:

- classificação frio/morno/quente e sinais explicáveis;
- regras de handoff;
- transições de estado;
- autorização por tenant;
- validação de saída estruturada.

### Integração

Cobrir:

- webhook -> persistência;
- persistência -> processamento;
- recuperação de conhecimento;
- IA simulada -> decisão;
- envio simulado -> atualização de status;
- painel -> API -> banco.

### Contrato

Fixtures reais anonimizadas ou payloads oficiais representativos para integração do WhatsApp e provedor de IA.

### E2E

Cenários mínimos:

1. dúvida simples permanece fria;
2. interesse crescente muda frio -> morno;
3. intenção de compra muda para quente;
4. lead quente gera prioridade no painel;
5. humano assume e bot para imediatamente;
6. humano devolve e bot retoma com contexto;
7. informação ausente não é inventada;
8. mensagem duplicada não recebe duas respostas;
9. usuário de uma empresa não acessa dados de outra.

## 21. Critérios de aceitação do MVP

O MVP estará funcional quando uma empresa piloto puder:

- conectar um número do WhatsApp suportado pela arquitetura;
- receber uma mensagem real no backend;
- obter uma resposta contextual da IA;
- cadastrar conhecimento comercial sem alterar código;
- observar temperatura, sinais e Next Best Action mudarem conforme a conversa;
- filtrar leads por prioridade;
- entender os sinais usados na qualificação;
- assumir uma conversa no painel e interromper a IA;
- devolver a conversa ao bot;
- operar sem mistura de dados entre tenants em testes;
- recuperar-se de duplicidade e falhas temporárias sem enviar respostas duplicadas.

## 22. Ordem de construção recomendada

A ordem de implementação será gerada somente depois do Product Definition Gate, a partir da spec e de tickets verticais. Este documento não prescreve uma sequência horizontal por banco/API/frontend.

## 23. Decisões deliberadamente adiadas

Não são requisitos indefinidos; são decisões de implementação que devem ser tomadas no plano técnico porque dependem de validação de versões, custo, ergonomia e operação no momento da implementação:

- framework HTTP específico do backend;
- framework web específico do painel;
- ORM/query builder específico;
- mecanismo de processamento assíncrono, se necessário;
- ferramenta de observabilidade além dos recursos nativos inicialmente disponíveis.

Essas escolhas não alteram as interfaces de domínio definidas aqui.

## 24. Resultado esperado

O produto deve parecer, para o cliente final, um atendente comercial rápido e natural. Para o proprietário do negócio, deve funcionar como uma central de atendimento e priorização comercial: conversas organizadas, leads explicáveis, intervenção humana controlada e conhecimento configurável.

O objetivo não é automatizar conversa por si só. É aumentar velocidade de atendimento, qualidade da resposta e capacidade de identificar e avançar oportunidades comerciais sem perder controle operacional.
