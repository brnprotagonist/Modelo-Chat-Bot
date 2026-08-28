# Workflow oficial — Modelo Chat Bot

Este documento define como o projeto deve evoluir da ideia até produção usando as skills de engenharia do Matt Pocock e `ponytail` como filtro permanente contra overengineering.

## Princípio central

**Decidir primeiro. Especificar depois. Programar por último.**

Nenhuma funcionalidade entra em implementação apenas porque parece útil. Antes do código, precisamos saber:

1. qual problema real ela resolve;
2. qual comportamento o usuário espera;
3. qual é a versão mínima que prova valor;
4. qual é o limite da função;
5. como verificaremos que funciona.

`ponytail` fica ativo em nível **full** durante design e implementação. Ele não pode simplificar segurança, privacidade, integridade de dados, validação em fronteiras ou comportamento explicitamente aprovado.

---

# Visão geral do fluxo

```text
IDEIA / NECESSIDADE
      |
      v
[0] SETUP DO PROJETO
setup-matt-pocock-skills
      |
      v
[1] DESCOBERTA
research + grill-with-docs + domain-modeling
      |
      +---- dúvida que só código/UI responde ----> prototype ----+
      |                                                         |
      v                                                         |
[2] MAPA DE DECISÕES <------------------------------------------+
wayfinder (quando o esforço for grande ou nebuloso)
      |
      v
[3] PRODUCT DEFINITION GATE
ponytail full
      |
      v
[4] ESPECIFICAÇÃO
 to-spec
      |
      v
[5] TICKETS VERTICAIS
 to-tickets
      |
      v
[6] IMPLEMENTAÇÃO DE 1 TICKET
 implement + ponytail + tdd
      |
      v
[7] REVISÃO
 code-review + ponytail
      |
      v
[8] COMMIT + PR
 git-commit
      |
      v
[9] MERGE / PILOTO
      |
      v
FEEDBACK REAL
      |
      +---- bug ----------> diagnosing-bugs ------+
      |                                           |
      +---- pedido externo -> triage -------------+--> novo ciclo
      |
      +---- dívida estrutural -> improve-codebase-architecture
```

---

# Fase 0 — Setup das skills do Matt Pocock

**Skill:** `setup-matt-pocock-skills`

Executar uma única vez antes de usar o fluxo completo.

Objetivo:

- definir GitHub Issues como tracker do projeto;
- definir os labels de triagem;
- configurar os documentos de domínio;
- estabelecer onde ficam `CONTEXT.md` e ADRs;
- registrar as regras que as outras skills devem seguir.

Configuração recomendada para este projeto:

- Issue tracker: **GitHub Issues** do `brnprotagonist/Modelo-Chat-Bot`;
- labels padrão: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`;
- domínio: começar com **single-context** enquanto o produto ainda é pequeno;
- ADR somente para decisões realmente caras de reverter.

Esta fase é configuração operacional, não desenvolvimento do chatbot.

---

# Fase 1 — Descoberta e revisão funcional

Esta é a fase atual do projeto.

## 1.1 Research

**Skill:** `research`

Usar quando uma decisão depende de fatos externos.

Exemplos neste projeto:

- capacidades e limites atuais da WhatsApp Cloud API;
- janela de atendimento e templates;
- handoff e coexistência com atendimento humano;
- preços dos provedores de IA;
- limites do Supabase;
- política de retenção de dados;
- recursos disponíveis para catálogo, mídia e mensagens interativas.

Regra:

**fato externo não é decidido por memória ou suposição; pesquisar primeiro em fonte primária.**

Resultado esperado:

```text
docs/research/<tema>.md
```

com links/citações das fontes oficiais.

## 1.2 Grill with docs

**Skills:** `grill-with-docs` + `grilling` + `domain-modeling`

É o instrumento principal para transformar uma ideia vaga em regras de produto precisas.

Cada função importante passa por perguntas concretas e cenários de borda.

Exemplo:

> O que exatamente torna um lead quente?

Não aceitamos apenas:

> "Quando ele demonstra interesse."

Precisamos testar cenários:

- perguntou preço apenas por curiosidade;
- perguntou preço e forma de pagamento;
- pediu desconto;
- pediu link para pagar;
- disse que vai pensar;
- sumiu depois de perguntar preço;
- voltou três dias depois querendo comprar.

O resultado é uma definição que outra pessoa consegue implementar sem adivinhar.

## 1.3 Domain modeling

**Skill:** `domain-modeling`

Conforme os termos forem fechados, registrar o vocabulário oficial.

Exemplos que precisam de definição canônica:

- Empresa
- Cliente
- Contato
- Conversa
- Lead
- Temperatura do lead
- Score
- Intenção de compra
- Estágio comercial
- Handoff
- Atendente humano
- Memória
- Base de conhecimento
- Produto
- Serviço
- Conversão

`CONTEXT.md` será apenas um glossário do domínio, sem detalhes de implementação.

---

# Fase 2 — Wayfinder para decisões grandes

**Skill:** `wayfinder`

Este projeto é grande o suficiente para usar Wayfinder durante a definição do produto.

Wayfinder não constrói o sistema. Ele constrói um **mapa das decisões que ainda precisam ser tomadas**.

## Mapa inicial recomendado

Destino:

> chegar a uma especificação completa do MVP comercial do Modelo Chat Bot, pronta para virar tickets de implementação sem decisões importantes em aberto.

Primeira fronteira de decisões:

### A. Atendimento humanizado

Definir:

- tom de voz;
- tamanho das respostas;
- uso de emojis;
- quando fazer perguntas;
- como evitar repetição;
- quando reconhecer que não sabe;
- quando encerrar naturalmente.

### B. Comportamento comercial

Definir:

- quando começar a vender;
- descoberta de necessidade;
- recomendação de produto;
- tratamento de objeções;
- tentativa de fechamento;
- intensidade comercial máxima permitida;
- quando parar de insistir.

### C. Qualificação de leads

Definir:

- sinais objetivos;
- score ou ausência de score;
- quente/morno/frio;
- promoção e rebaixamento;
- confiança da classificação;
- explicação para o proprietário;
- prioridade de atendimento.

### D. Atendimento humano

Definir:

- gatilhos de handoff;
- solicitação explícita de humano;
- reclamações;
- baixa confiança;
- fechamento de alto valor;
- comportamento do bot durante atendimento humano;
- retomada automática ou manual.

### E. Conhecimento

Definir:

- quais fontes podem alimentar o bot;
- produtos e serviços;
- preços;
- FAQ;
- políticas;
- documentos;
- informação dinâmica;
- comportamento quando a informação não existe.

### F. Memória

Definir:

- contexto da conversa;
- fatos persistentes;
- o que nunca deve ser memorizado;
- duração da memória;
- correção e exclusão;
- privacidade.

### G. Painel do proprietário

Definir o mínimo necessário para o MVP:

- inbox;
- lista de leads;
- temperatura;
- justificativa da classificação;
- assumir conversa;
- devolver conversa ao bot;
- configurações essenciais.

### H. Personalização por empresa

Definir quais diferenças devem ser configuração e quais não precisam existir no MVP.

### I. Métrica de sucesso

Definir como saberemos se o produto funciona:

- tempo da primeira resposta;
- conversas resolvidas;
- handoffs;
- leads quentes;
- conversões;
- intervenção humana;
- erros/alucinações.

---

# Fase 3 — Product Definition Gate

O status operacional atual deste gate fica em `docs/PRODUCT-DEFINITION-GATE.md`.

Nenhum código começa antes deste gate.

Para liberar desenvolvimento, precisamos conseguir responder **sim** para tudo abaixo.

## Gate de produto

- [ ] sabemos exatamente quem é o usuário do MVP;
- [ ] sabemos qual empresa será o piloto ou qual perfil representa o piloto;
- [ ] atendimento humanizado está definido por exemplos concretos;
- [ ] comportamento comercial está definido;
- [ ] classificação de leads está definida;
- [ ] handoff está definido;
- [ ] memória está definida;
- [ ] base de conhecimento está definida;
- [ ] painel mínimo está definido;
- [ ] métricas do piloto estão definidas;
- [ ] funções fora do MVP estão explicitamente listadas.

## Ponytail Gate

Para cada função proposta, responder na ordem:

1. **Isso precisa existir no MVP?**
2. **O WhatsApp, banco ou plataforma já oferece isso nativamente?**
3. **Uma regra simples resolve antes de criar um subsistema?**
4. **Já existe algo no projeto que cobre isso?**
5. **É possível provar a necessidade antes de adicionar dependência?**
6. **Estamos criando configuração para algo que só tem um caso real?**
7. **Estamos criando abstração com uma única implementação?**
8. **Estamos construindo para um cliente futuro imaginário?**

Se qualquer função existir somente para "talvez no futuro", ela sai do MVP.

## Simplificações recomendadas pelo Ponytail para o primeiro MVP

Enquanto não houver evidência contrária:

- um **modular monolith**, não microservices;
- um provedor de IA inicialmente, com troca somente quando existir necessidade real;
- nenhum framework próprio de agentes;
- nenhuma arquitetura de quatro agentes independentes apenas porque conceitualmente existem quatro responsabilidades;
- classificação simples e explicável antes de ML dedicado;
- PostgreSQL antes de adicionar bancos especializados;
- busca simples antes de RAG/vector search se a base piloto couber em contexto confiável;
- painel mínimo, não CRM completo;
- um canal: WhatsApp;
- sem billing SaaS;
- sem onboarding self-service;
- sem automação de campanhas;
- sem aplicativo mobile;
- sem customização de código por cliente;
- sem abstrações especulativas para integrações ainda inexistentes.

Adicionar complexidade somente quando uma necessidade real ultrapassar o teto da solução simples.

---

# Fase 4 — Especificação

**Skill:** `to-spec`

Somente depois do Product Definition Gate.

A spec deve transformar as decisões já tomadas em:

- Problem Statement;
- Solution;
- User Stories extensas;
- Implementation Decisions;
- Testing Decisions;
- Out of Scope;
- Further Notes.

`to-spec` não deve abrir novas discussões. Se durante a escrita surgir uma decisão fundamental ainda em aberto, a spec para e o assunto volta ao Wayfinder/grilling.

## Regra Ponytail na spec

Toda decisão técnica precisa justificar uma necessidade atual.

Não incluir:

- extensibilidade futura sem caso de uso;
- abstrações preventivas;
- serviços que não entregam uma user story atual;
- infraestrutura escolhida apenas por escala hipotética.

---

# Fase 5 — Tickets verticais

**Skill:** `to-tickets`

A spec aprovada vira tickets **tracer bullet**.

Cada ticket deve entregar comportamento observável de ponta a ponta.

## Ruim

```text
Ticket 1: criar banco
Ticket 2: criar API
Ticket 3: criar frontend
```

Isso são fatias horizontais.

## Bom

```text
Ticket 1:
Cliente envia uma mensagem no WhatsApp e ela aparece na inbox do proprietário.

Ticket 2:
Bot responde uma dúvida conhecida e a resposta aparece no histórico.

Ticket 3:
Uma conversa com sinais de compra aparece como lead quente para o proprietário.
```

Cada ticket declara seus blockers.

## Gate de ticket

Antes de marcar `ready-for-agent`:

- [ ] existe valor verificável;
- [ ] cabe em uma sessão de implementação;
- [ ] critérios de aceitação estão claros;
- [ ] blockers estão explícitos;
- [ ] não mistura funcionalidades independentes;
- [ ] não contém trabalho "para o futuro".

---

# Fase 6 — Implementação

**Skills:** `implement` + `ponytail` + `tdd`

Um ticket por branch/contexto sempre que possível.

Fluxo:

```text
Ticket ready-for-agent
        |
        v
ler CONTEXT.md + ADRs + ticket
        |
        v
Ponytail: menor solução correta
        |
        v
confirmar seam de teste
        |
        v
RED
escrever um teste de comportamento
        |
        v
GREEN
mínimo código para passar
        |
        v
próximo comportamento
        |
        v
checks completos
```

## Regras TDD

- testar comportamento, não internals;
- escolher seams públicos antes de escrever testes;
- um red → green por comportamento;
- não escrever todos os testes antes de todo o código;
- não adicionar funcionalidade que o teste atual não exige;
- mocks somente quando a fronteira realmente exigir.

## Regras Ponytail durante implementação

- procurar antes de criar;
- stdlib primeiro;
- recurso nativo da plataforma antes de biblioteca;
- dependência já instalada antes de uma nova;
- banco/constraint antes de lógica duplicada na aplicação;
- evitar interface com uma implementação;
- evitar factory com um produto;
- evitar arquivo que só repassa chamadas;
- poucos arquivos;
- menor diff correto;
- segurança, validação e integridade nunca são simplificadas.

---

# Fase 7 — Code review

**Skills:** `code-review` + `ponytail`

Toda implementação deve ser revisada contra `main` em dois eixos independentes.

## Standards

Pergunta:

> o código segue os padrões do repositório e tem uma estrutura saudável?

Inclui análise de smells como:

- duplicação;
- speculative generality;
- shotgun surgery;
- middle man;
- nomes misteriosos;
- primitive obsession;
- abstrações desnecessárias.

## Spec

Pergunta:

> implementamos exatamente o que o ticket/spec pediu?

Verificar:

- requisito faltando;
- comportamento parcial;
- comportamento incorreto;
- scope creep.

## Ponytail Review

Antes do PR ser considerado pronto:

```text
O que conseguimos deletar sem perder requisito?
```

Se nada, ótimo. Se existir código especulativo, remover antes do merge.

---

# Fase 8 — Commit e Pull Request

**Skill:** `git-commit`

Regras:

- Conventional Commits;
- uma mudança lógica por commit;
- nunca commit direto em `main` para funcionalidade;
- PR sempre ligado ao ticket/spec quando houver;
- testes e checks verdes antes de merge;
- nenhuma credencial ou segredo versionado.

Fluxo Git:

```text
main
 |
 +--- feature/<ticket>
          |
          +--- commits pequenos
          |
          +--- code-review
          |
          +--- PR
                 |
                 +--- checks
                 +--- aprovação
                 +--- merge
```

---

# Fase 9 — Piloto e aprendizado

Depois de uma vertical slice útil em produção/piloto, medir comportamento real antes de expandir.

Perguntas:

- clientes entendem as respostas?
- o bot resolve dúvidas?
- a conversa parece natural?
- quantos leads são classificados corretamente?
- falsos quentes acontecem?
- falsos frios acontecem?
- vendedores realmente usam a classificação?
- quando eles assumem a conversa?
- onde o bot inventa ou erra?
- quais funções ninguém usa?

Feedback real volta ao início do fluxo.

---

# Fluxos auxiliares

## Bug difícil

**Skill:** `diagnosing-bugs`

```text
bug -> reproduzir -> feedback loop vermelho -> causa raiz -> teste de regressão -> correção
```

Não corrigir apenas o sintoma.

## Solicitação externa

**Skill:** `triage`

Usar para bugs e pedidos que chegam de fora.

Não usar `triage` nos tickets gerados por `to-tickets`; eles já nascem preparados para agente.

## Arquitetura ficando ruim

**Skill:** `improve-codebase-architecture`

Usar para encontrar oportunidades de aprofundar módulos e melhorar seams.

A oportunidade encontrada não deve ser implementada automaticamente. Ela volta para:

```text
improve-codebase-architecture
        -> grill-with-docs
        -> spec/ticket
        -> implement
```

## Questão impossível de decidir no papel

**Skill:** `prototype`

Criar protótipo descartável somente para responder uma pergunta.

Exemplos:

- como deve funcionar visualmente a inbox;
- qual interação para assumir conversa;
- se uma state machine de handoff faz sentido;
- como visualizar score e sinais do lead.

O protótipo fica fora de `main`. Somente a decisão validada entra no produto.

## Contexto ficou grande

**Skill:** `handoff`

Usar nas fronteiras de fase ou ao mover trabalho para outro ambiente/diretório/agente.

---

# Workflow específico do Modelo Chat Bot

## Etapa atual

**Status: REVISÃO FUNCIONAL — PROGRAMAÇÃO PAUSADA.**

Decisões já fechadas e que não precisam voltar ao Wayfinder sem nova evidência:

- função principal: vendedor virtual especializado por empresa;
- motor único + Playbook Comercial por empresa;
- Meta WhatsApp Cloud API;
- OpenAI GPT-5.6 Luna como modelo inicial do MVP;
- Neon PostgreSQL multi-tenant;
- Neon Managed Better Auth para o painel ADM;
- Railway para backend/webhook;
- Cloudflare Pages + DNS/TLS + R2 quando necessário;
- painel próprio;
- sem alta disponibilidade complexa no MVP.
- fluxo padrão de orçamento: IA coleta contexto -> ADM aprova preço ou assume -> IA retoma quando autorizado;

O PR de implementação `#5` permanece Draft e não deve ser mergeado nem receber novas funcionalidades até o Product Definition Gate ser concluído.

## Ordem recomendada das próximas sessões

### Sessão 1 — Atendimento humanizado

Skills:

```text
grill-with-docs
+ domain-modeling
+ ponytail
```

Saída: regras concretas de como o bot fala e conduz a conversa.

### Sessão 2 — Vendas

Definir descoberta, recomendação, objeções e fechamento.

### Sessão 3 — Lead qualification

Definir frio/morno/quente, sinais, score se realmente necessário e mudanças de estado.

### Sessão 4 — Handoff humano

Definir exatamente quando, como e para quem transferir.

### Sessão 5 — Conhecimento e memória

Definir o que o bot sabe, como consulta e o que persiste entre conversas.

### Sessão 6 — Painel do proprietário

Usar `prototype` se precisarmos ver opções concretas de UI antes de decidir.

### Sessão 7 — MVP e métricas

Aplicar `ponytail full` agressivamente para remover tudo que não precisamos provar no primeiro piloto.

### Sessão 8 — Fechar Wayfinder

Todas as decisões necessárias devem estar resolvidas ou explicitamente fora do escopo.

### Sessão 9 — `to-spec`

Gerar a spec oficial do MVP.

### Sessão 10 — `to-tickets`

Transformar a spec em tracer bullets.

### Sessões seguintes — implementação

Um ticket por vez:

```text
implement -> tdd -> ponytail -> code-review -> git-commit -> PR
```

---

# Definição de pronto para começar a programar

Só retomamos implementação quando:

```text
Wayfinder sem decisões críticas abertas
+
Product Definition Gate completo
+
Spec aprovada
+
Tickets verticais aprovados
+
Seams de teste acordados
```

Até lá, qualquer código é experimento/protótipo e não produção.

---

# Regra final

O objetivo do workflow não é criar mais processo.

Ele existe para evitar duas coisas caras:

1. construir a solução errada rapidamente;
2. construir uma solução correta com complexidade que ainda não precisamos.

Matt Pocock organiza **como chegamos a decisões implementáveis**.

Ponytail garante que, quando chegarmos lá, **construímos a menor solução que realmente resolve o problema**.
