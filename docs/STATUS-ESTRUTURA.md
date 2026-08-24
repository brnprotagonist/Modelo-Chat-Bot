# Status da estrutura — 2026-08-24

Este documento consolida o estado atual das decisões do Modelo Chat Bot. Ele não substitui as especificações detalhadas em `docs/product/`, `docs/REQUISITOS.md` ou `docs/DECISOES-PENDENTES.md`; serve como visão rápida do que já foi aprovado e do que ainda bloqueia a retomada da implementação.

## Já aprovado

### Produto e arquitetura

- Vendedor virtual especializado por empresa.
- Motor único reutilizável + Playbook Comercial por empresa.
- WhatsApp Business Platform / Meta Cloud API como canal oficial.
- OpenAI como provedor inicial e `gpt-5.6-luna` como modelo inicial do MVP.
- Sem roteamento multi-modelo no MVP.
- Supabase/PostgreSQL como camada de dados.
- VPS multiempresa como hospedagem inicial.
- Cloudflare na borda, com Tunnel como estratégia inicial.
- Painel próprio, com escopo mínimo ainda pendente.
- Sem alta disponibilidade complexa, billing SaaS, onboarding self-service ou customização de código por cliente no primeiro MVP.

### Motor comercial

- Vendedor Consultivo Adaptativo.
- AICRA.
- Next Best Action adaptativa.
- Recomendação ativa baseada no Playbook.
- Perguntas enxutas e respostas curtas.
- Personalidade de especialista próximo e espelhamento moderado.
- Fechamento progressivo.
- Uma tentativa de recuperação após recusa.
- Persuasão somente com fatos reais.
- Value Mirror, Friction Killer, Trust Stack, Buyer Control Check, Curiosity Signal e No Price Dodging.
- Qualificação dinâmica em frio, morno e quente, sem score numérico de 0 a 100.
- Registro dos sinais, motivo da classificação e próxima ação recomendada.

### Memória, conhecimento e multimodalidade

- Contato separado de Oportunidade.
- Fatos declarados separados de inferências da IA.
- Resumo comercial vivo por oportunidade.
- Histórico de orçamento sem reutilização automática de preço antigo.
- Isolamento de memória e dados por empresa.
- Multimodal Sales Core para texto, áudio, imagem e documentos.
- Knowledge Source Registry com versão, validade e hierarquia de autoridade.
- Knowledge Gap e Knowledge Conflict em vez de invenção de resposta.
- Web search livre desativada para fatos específicos da empresa.
- Voice notes com transcrição.
- Imagem com separação entre fato visível, inferência e incerteza.
- Documentos enviados pelo cliente tratados como entrada não confiável.
- Assets da empresa só entram na base após aprovação.
- Conversation Lock, idempotência e fallbacks explícitos.

### Orçamento e atendimento humano

- Serviços podem usar preço fixo aprovado ou orçamento humano, conforme o Playbook.
- Para orçamento humano, a IA coleta o contexto mínimo antes de envolver o ADM.
- Cada solicitação de orçamento possui identificação própria.
- Caminho preferencial: ADM informa valor/condições e a IA continua a venda.
- Alternativa: ADM assume a conversa e silencia a IA.
- Retorno do humano para a IA é explícito.
- Mudança relevante de escopo exige nova aprovação de orçamento.
- O sistema deve impedir respostas simultâneas de humano e IA.

### Cobrança, pagamento e fechamento

- Pix como caminho padrão quando autorizado pelo Playbook.
- Bot envia valor/sinal e dados Pix aprovados e solicita comprovante.
- Comprovante recebido gera `PAYMENT_PENDING_VERIFICATION`.
- O comprovante não confirma pagamento sozinho.
- ADM recebe comprovante, cliente, pedido, valor esperado e resumo do orçamento.
- ADM pode confirmar, apontar valor divergente, marcar pagamento não localizado ou assumir a conversa.
- Pagamento confirmado gera `PAYMENT_CONFIRMED`.
- Cartão, boleto e outros meios não automatizados seguem para `HANDOFF_PAYMENT`.
- Dados de cartão não são coletados pelo WhatsApp.
- Após confirmação do pagamento, a oportunidade vira `WON`.
- O contato passa a `CUSTOMER` / Cliente para aquela empresa.
- Exibição preferencial no painel: `Cliente — <nome>`.
- ADM recebe resumo da venda.
- Conversa muda para `HUMAN_ACTIVE`.
- IA fica silenciosa naquela oportunidade fechada.
- Não existe retorno automático para a IA após pagamento.
- Nova necessidade futura do mesmo contato pode abrir uma nova oportunidade.

### Reativação comercial

- Não haverá follow-up automático por cadência no primeiro MVP.
- Reativação será manual, solicitada por ADM autorizado.
- Antes do disparo, o sistema monta a audiência elegível, exclui contatos bloqueados, mostra quantidade e mensagem/template, alerta sobre possível cobrança da Meta e exige confirmação explícita.

### Privacidade e retenção

- Minimização de dados.
- Dados sensíveis fora da memória comercial por padrão.
- Aviso de privacidade simples e política completa versionada.
- Mídias brutas: 30 dias após encerramento da oportunidade.
- Mensagens e transcrições: 90 dias após encerramento.
- Memória comercial estruturada: 12 meses desde a última atividade.
- Logs técnicos comuns: 30 dias.
- Auditoria comercial crítica: 12 meses.
- Incidentes: prazo regulatório aplicável.
- Fluxo `PRIVACY_REQUEST` para acesso, correção e exclusão.
- Decisões de correção/exclusão dependem de autorização adequada.
- Isolamento por tenant e auditoria de ações críticas.

### Métricas e evolução

- Métrica principal do piloto: `QUOTE_TO_WON_RATE`.
- Também serão medidos Conversation → Quote, tempo até Quote Ready, intervenções humanas antes de WON, motivos de perda, Knowledge Gap Rate, Unexpected Handoff Rate, Repeated Question Rate, falhas de entendimento de mídia, custo por oportunidade e Cost per WON quando houver dados suficientes.
- Falhas críticas têm alvo zero e são registradas separadamente.
- Não haverá meta percentual inventada antes de baseline real.
- Primeiras 50–100 conversas/saídas relevantes terão revisão manual intensiva.
- Evolução do vendedor será Eval-Driven com Core Sales Evals + Client Evals.
- Fine-tuning fica fora do primeiro MVP.

### Piloto

- Robinson & Robinson é o primeiro Playbook real/piloto de validação.
- A programação permanece pausada até o Product Definition Gate ser concluído.
- O PR de implementação #5 permanece Draft e não deve ser mergeado antes desse gate.

## Falta definir ou concluir

### 1. Playbook final da Robinson & Robinson

Bloqueado pelas respostas do proprietário. Precisamos validar:

- serviços oferecidos;
- materiais;
- informações mínimas necessárias para orçamento;
- logística e área de atendimento;
- formas e regras de pagamento;
- garantias;
- diferenciais;
- FAQ e objeções específicas;
- limites do que o bot pode prometer;
- situações específicas de handoff.

### 2. Painel mínimo do ADM

É a última grande rodada funcional planejada. Precisamos fechar exatamente quais ações e informações entram no primeiro MVP, incluindo o mínimo necessário para:

- visualizar conversas e oportunidades;
- identificar leads quentes;
- visualizar sinais e motivo da classificação;
- receber e responder solicitações de orçamento;
- verificar pagamentos;
- assumir conversa;
- devolver conversa para a IA quando permitido;
- visualizar clientes e oportunidades `WON`;
- acessar as métricas essenciais do piloto.

O painel não deve virar um CRM completo no primeiro MVP.

### 3. Client Evals da Tapeçaria

Após consolidar o Playbook, criar ou ajustar os testes específicos que validam se o bot:

- responde conforme informações reais da Robinson & Robinson;
- coleta os dados necessários para orçamento;
- não inventa preço, prazo, garantia ou material;
- aplica corretamente as regras comerciais e de handoff da empresa;
- conduz os cenários críticos de orçamento, Pix e pós-pagamento.

### 4. Product Definition Gate

Executar a revisão final do checklist do produto e confirmar que nenhuma decisão crítica continua aberta. Também registrar explicitamente o que ficará fora do primeiro MVP.

### 5. Spec oficial do MVP

Depois do Product Definition Gate, transformar as decisões aprovadas em uma especificação única e implementável. A spec não deve abrir novas decisões de produto.

### 6. Tickets verticais

Transformar a spec em tracer bullets com comportamento observável de ponta a ponta, critérios de aceitação e blockers claros.

### 7. Retomar implementação

Somente após Playbook, Client Evals, Product Definition Gate, spec e tickets estarem fechados. A implementação deve ocorrer ticket por ticket com TDD, Ponytail, code review, commit e PR.

## Fluxo restante

```text
respostas do proprietário
→ consolidar Playbook da Robinson & Robinson
→ criar/ajustar Client Evals
→ fechar painel mínimo
→ concluir Product Definition Gate
→ gerar spec oficial do MVP
→ gerar tickets verticais
→ retomar implementação
→ piloto controlado
```
