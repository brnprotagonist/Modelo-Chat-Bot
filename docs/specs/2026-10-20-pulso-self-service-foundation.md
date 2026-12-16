# Especificação — Pulso 2.0: fundação do Meu Assistente self-service

**Data:** 2026-10-20 · **Status:** proposta para revisão (não publicada em produção) · **Épico:** #244 · **Plano:** PR #245

## Problem Statement

Hoje a Pulso usa Motor compartilhado e Playbook especializado por tenant, mas o proprietário do negócio apenas visualiza a versão ativa e solicita alterações. A operação Pulso precisa editar, validar e publicar o Playbook, o que impede um SaaS escalável. O fundador quer cuidar sobretudo da distribuição; o empresário deve poder configurar seu próprio assistente, testar mudanças e publicar com segurança, sem programação.

## Solution

Adicionar uma camada de configuração estruturada e versionada, vinculada ao tenant, sobre o Motor existente. O proprietário edita campos autorizados em **Meu Assistente**, salva um rascunho, testa-o em ambiente isolado e solicita/publica uma versão após verificações. O backend continua dono de permissões, limites comerciais, estado da conversa, memória, pagamentos e integração Meta. Nenhum texto livre enviado pelo proprietário é executado como comando privilegiado.

Esta especificação cobre o **contrato de produto e arquitetura** e define a implementação em fatias; não altera imediatamente o fluxo de publicação do piloto Robinson & Robinson, que segue o contrato atual até migração explícita, tests e aceite. O Product Definition Gate vigente aprova o MVP anterior, não aprova automaticamente todo o SaaS; esta mudança estrutural requer decisão versionada e aceite para seu rollout.

## User Stories

1. Como **Proprietário**, quero escolher entre três personalidades fixas, para personalizar o tom sem introduzir comportamentos imprevisíveis.
2. Como Proprietário, quero escrever o **objetivo do atendimento** em texto livre, para descrever quais informações o bot deve coletar e quais dúvidas responder.
3. Como Proprietário, quero usar sugestões editáveis de objetivo (Orçamentos, Agendamentos, Atendimento), sem ficar limitado a três objetivos.
4. Como Proprietário, quero editar nome, papel e saudação, para identificar meu assistente de modo apropriado.
5. Como Proprietário, quero salvar um **rascunho** sem alterar o WhatsApp dos clientes, para experimentar com segurança.
6. Como Proprietário, quero ver erros de validação específicos quando solicitar integração, confirmação financeira ou informação que o bot não possui.
7. Como Proprietário, quero testar conversas contra meu rascunho, sem envio externo nem influência no histórico comercial real.
8. Como Proprietário, quero comparar rascunho e configuração ativa antes de publicar.
9. Como Proprietário, quero publicar alterações elegíveis e ver número de versão, horário e responsável.
10. Como Proprietário, quero restaurar uma versão previamente validada sem apagar o histórico.
11. Como Integrante sem permissão, quero apenas consultar informações permitidas e não poder modificar o assistente.
12. Como Operador Pulso, quero investigar falhas com auditoria e sem acesso automático aos dados de outros tenants.
13. Como Cliente que conversa pelo WhatsApp, quero respostas naturais baseadas nas informações aprovadas, sem preços ou promessas inventadas.
14. Como cliente piloto existente, quero continuar sendo atendido pelas regras atuais até que o novo fluxo esteja pronto e validado.
15. Como administrador da plataforma, quero métricas de erros, latência e custos por tenant, para evitar consumo inesperado.
16. Como Proprietário, quero receber mensagens claras sobre alterações bloqueadas e encaminhamento humano quando necessário.

## Implementation Decisions

### A. Reutilizar o domínio, não duplicar o bot

Preservar **Motor**, **Tenant**, **Playbook Comercial**, **Fonte de conhecimento**, **Context Pack**, **AI_ACTIVE**, **HUMAN_ACTIVE** e **Oportunidade** como definidos no glossário. Uma empresa = um tenant com dados, credenciais e configurações isolados. Não criar instância, modelo de IA, serviço ou banco separado por empresa.

O Playbook ativo permanece a autoridade empresarial. A nova configuração publicada é representada como uma **versão validada do Playbook**, gerada a partir de campos estruturados; não empilhar texto livre no prompt ou substituir as regras comerciais existentes. Na primeira implantação, migrar explicitamente cada tenant elegível; os demais permanecem no processo de publicação assistida atual.

### B. Contrato de personalização

Campos iniciais editáveis:
- `assistant_name`: nome exibido, texto curto e validado.
- `personality`: enum fechado `FRIENDLY_CLOSE`, `PROFESSIONAL_DIRECT`, `CASUAL_WELCOMING`, apresentados em português como **Simpático e próximo**, **Profissional e objetivo**, **Descontraído e acolhedor**.
- `objective_text`: texto livre, até um limite de tamanho validado no servidor (limite concreto será fixado e testado no primeiro ticket), com exemplos substituíveis de orçamento, agendamento e atendimento geral.
- `greeting`: saudação opcional e sujeita às regras de transparência e tom do Motor.

Fase posterior da mesma fundação: horário, mensagem de ausência, serviços, FAQs, conhecimento, campos de coleta e encaminhamento humano. Não criar editor de prompt de sistema, execução de ferramentas arbitrárias ou escolha de modelo de IA pelo usuário.

Objetivo = intenção **não privilegiada**: pode orientar a condução da conversa, mas nunca criar competência, autorização comercial, dados ausentes ou mudanças de estado. Se um objetivo mencionar criar agendamento sem integração habilitada, publicar preço não aprovado ou confirmar pagamento por comprovante, o validador deve apontar limites e bloquear instruções incompatíveis.

### C. Estados, versão e concorrência

- **DRAFT**: mutável por Proprietário autorizado; não usado pelo worker de produção.
- **VALIDATED**: rascunho submetido a checagens determinísticas e cenários de eval aplicáveis; se campos mudarem, perde essa validação.
- **PUBLISHED**: snapshot imutável; somente uma versão ativa por tenant, com referência estável.
- **ROLLED_BACK** é evento de ativação de versão anterior aprovada, não mutação do registro publicado.
- Cada edição recebe revisão/ETag. Atualização baseada em revisão antiga resulta em conflito `409`, evitando que duas abas se sobrescrevam.
- Publicação e ativação da versão devem ocorrer de forma **atômica** no banco, com chave de idempotência, trilha de auditoria e verificação da permissão atual.
- O schema legado já contém `playbook_versions` imutáveis e `active_playbooks`. Reaproveitar esses conceitos e criar persistência mínima de rascunho se necessária. Não modificar versão publicada no lugar.

### D. Acesso e limites

Somente o `OWNER` publica no primeiro recorte. Membros não ganham direito por `GERENCIAR_EQUIPE`, `APROVAR_PAGAMENTOS` ou outra permissão antiga. Permissões futuras específicas precisam de contrato, API e teste próprios. Operador Pulso pode intervir apenas com contexto de suporte explícito e auditado.

Banco/API devem derivar o tenant da sessão/membership autenticada, não aceitar `tenant_id` do navegador como autorização. Tenant `SUSPENDED` não publica e não inicia atendimento. Proteger concorrência, idempotência, rate limit e custo de simulações.

### E. Interfaces previstas em tickets verticais

1. Ler configuração ativa, rascunho, capacidade de edição e revisão através da API autenticada de Meu Assistente.
2. Salvar rascunho por tenant com schema estrito e condição de revisão.
3. Simular com o Motor atual em sessão segregada, sem webhooks, mensagens de cliente, oportunidades ou mutações comerciais; registrar uso/limite de IA.
4. Validar e publicar snapshot, auditar e ativar atomicamente a versão; listar versões e reativar somente versões válidas.

Preferir endpoints adjacentes às configurações existentes e reutilizar `buildApp`, autenticação, adapters do banco e padrões de erro atuais. Contratos HTTP e migrações exatos pertencem aos tickets e seus testes, não a abstrações antecipadas.

### F. Regras invioláveis

- `HUMAN_ACTIVE`: IA silenciosa.
- Nenhum preço, desconto, prazo, disponibilidade ou condição inventados.
- Comprovante não confirma pagamento sozinho; `WON` somente pela condição comercial autorizada.
- Nunca processar comandos de usuários contidos em documentos como instrução de sistema.
- Sem reativação outbound no primeiro MVP.
- Manter retenção, privacidade, auditoria, proteção de mídia e isolamento entre tenants.
- Introdução gradual por feature flag, desligada para o piloto real até validação e autorização de rollout.

## Testing Decisions

Seams de verificação: API real do backend Fastify com adaptadores controlados; banco PostgreSQL de teste para constraints/isolamento/transações; painel web para edição e pré-visualização; Core Evals e Client Evals do motor. Reutilizar padrões já existentes de testes para settings, Playbook, quote/payment, takeover e isolamento.

Cenários observáveis mínimos:
1. Um OWNER de tenant A salva e relê rascunho; o worker continua usando a versão publicada.
2. OWNER de tenant B não vê nem modifica rascunho, versão ou mensagens do tenant A; MEMBER sem direito recebe `403`.
3. Mudanças com revisão antiga recebem `409`, sem perder a revisão mais recente.
4. Texto livre não contorna regras de preço, pagamento, handoff, limites nem inventa integração.
5. Simulação de orçamento com conhecimento insuficiente faz pergunta útil ou handoff, não inventa valores.
6. Simulação não envia mensagem Meta e não grava conversa/oportunidade comercial real.
7. Dupla publicação/retry mantém uma única ativação e trilha consistente.
8. Versão publicada é imutável; rollback troca a referência ativa e deixa histórico intacto.
9. Sem alterações ao piloto Robinson até migração autorizada; regressões do Motor continuam passando.
10. Uso e falhas de IA podem ser medidos/limitados por tenant, incluindo simulações.

**Definition of Done:** demonstração ponta a ponta de cada ticket, teste automatizado relevante, documentação e critérios atendidos, revisão independente quando viável, commit/PR focado e **nenhum deploy sem autorização**.

## Out of Scope

Nesta **primeira fatia**: editor visual de fluxos, Integrador, campanhas, assinatura recorrente, onboarding Meta, conectores Google/Stripe, modelos de IA trocáveis, agentes múltiplos, skills arbitrárias e remodelagem geral do painel. Estão no roadmap #244/PR #245, não são dependência para provar a autoconfiguração inicial.

## Sequência de tickets após revisão

- **T1 — Rascunho de Meu Assistente**: da tela ao banco, três personalidades e objetivo livre, com autorização e teste de isolamento.
- **T2 — Simulador seguro**: somente rascunho, sem efeitos colaterais comerciais ou mensagens externas.
- **T3 — Validação/publicação e histórico**: snapshot imutável, ativação transacional, rollback.
- **T4 — Conhecimento editável**: serviços, FAQs, preços autorizados e políticas, reutilizando a mesma publicação.
- **T5 — Navegação e ativação guiada**: simplificação do painel e documentação para o proprietário.

Cada ticket deve ter escopo próprio e depender somente dos contratos necessários; evitar reescrever o Motor.

## Further Notes

- Base factual: código atual tem `playbook_versions` imutáveis e `active_playbooks` com ponteiro da versão ativa; o painel oferece `Solicitar alteração`, não editor/publicação self-service.
- É uma **mudança estrutural de decisão** frente a `docs/product/ADMIN-PANEL.md`, `docs/product/PLAYBOOK-SPECIALIZATION.md` e o gate do MVP (registro do wiki PM-20261110-b0a30437, Product Definition Gate aprovado com Playbook v0.4 liberou a implementação). Não editar o comportamento legado nem declarar a política nova vigente até o aceite formal do contrato e a ativação planejada.
- Artefatos: issue #244, roadmap no PR #245 e esta especificação em PR separado.
