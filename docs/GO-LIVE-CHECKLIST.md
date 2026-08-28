# Checklist para colocar o bot em funcionamento

Data da fotografia: **27/08/2026**

Status: **definição pronta para o Product Definition Gate; bloqueio externo restante: validação formal do Playbook por Daniel Prado; implementação funcional ainda não iniciada sob a arquitetura final**.

## Resumo executivo

O maior trabalho conceitual já foi feito: canal, comportamento comercial, qualificação, memória, orçamento humano, cobrança Pix, handoff, privacidade, métricas e controle de acesso estão definidos.

O que impede o bot de operar hoje está separado em quatro etapas claras:

1. receber a validação formal do Playbook v0.4 por Daniel Prado;
2. aprovar o Product Definition Gate e, só então, gerar spec/tickets;
3. implementar o fluxo de ponta a ponta sob Railway + Neon + Cloudflare;
4. configurar credenciais reais, executar testes/evals e autorizar o piloto.

Todas as decisões de produto conhecidas que não dependem dessa validação já estão fechadas. O estado canônico do gate fica em `docs/PRODUCT-DEFINITION-GATE.md`.

---

## 1. Fechar o Playbook da Robinson & Robinson — BLOQUEIO DE PRODUTO

Todos os itens comerciais conhecidos estão fechados; resta apenas a validação formal. Histórico:

- ~~nome/identidade do assistente~~ — **FECHADO: Assistente virtual da Robinson & Robinson**;
- ~~identidade e números oficiais do piloto~~ — **FECHADOS: proprietário e canais definidos**;
- ~~horário exato de atendimento humano~~ — **FECHADO: seg–sáb 08h–18h; domingo sob disponibilidade; bot 24/7**;
- ~~validade do orçamento~~ — **FECHADA: 7 dias corridos, com revalidação humana após vencimento**;
- ~~política de cancelamento após sinal~~ — **FECHADA: decisão sempre humana; bot não promete devolução/retenção**;
- ~~limite/autoridade de desconto~~ — **FECHADO: sem desconto automático; decisão humana caso a caso**;
- ~~regras de parcelas e juros~~ — **FECHADAS: decisão humana por orçamento; IA não calcula juros**;
- ~~procedimento detalhado de garantia e retrabalho~~ — **FECHADO: 90 dias + triagem pela IA + decisão humana de cobertura**;
- ~~endereço textual~~ — **FECHADO: Rua Ayrton Senna da Silva, 278, Bertioga, SP**;
- ~~CNPJ~~ — **ADIADO para cadastro posterior; não bloqueia o Playbook e não pode ser inferido/pesquisado para uso automático**;
- ~~referências de catálogo~~ — **FECHADAS: conjunto oficial curado; links/metadados como referência, sem espelhamento automático de imagens externas**;
- ~~métricas históricas~~ — **FECHADAS COMO VAZIAS: sem backfill; baseline começa com o piloto**;
- ~~exemplos finais de conversa~~ — **CRIADOS em `CONVERSATION-EXAMPLES.md`**;
- validação formal do proprietário sobre o Playbook, com mensagem pronta em `docs/clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md`;

O modelo de equipe/permissões já está fechado em `docs/product/ACCESS-CONTROL.md`.

## 2. Painel mínimo — FECHADO

A direção visual e funcional do MVP foi aprovada em 26/08/2026. O contrato está em `docs/product/ADMIN-PANEL.md`.

O painel reproduz a referência anexada com fidelidade máxima no desktop e mantém:

- sidebar: Hoje, Conversas, Oportunidades, Clientes, Métricas e Configurações;
- quatro cards de pendência;
- números rápidos;
- lista de conversas + chat + contexto comercial;
- orçamento, confirmação de pagamento e funil no `Hoje`;
- equipe/permissões dentro de `Configurações`;
- tela `Métricas` equivalente em mobile e desktop;
- temas Claro, Escuro e Automático do sistema com paridade total;
- autorização real sempre validada no backend.

Não redesenhar essa composição durante a implementação sem nova aprovação.

O mapa pré-gate de implementação do painel está em `docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md`. Ele organiza frontend, backend, Neon, permissões, WhatsApp, métricas, temas, testes e ordem vertical, mas não substitui a spec/tickets exigidos pelo workflow.

## 3. Concluir o Product Definition Gate

O painel mínimo e a infraestrutura já estão fechados. O item funcional ainda aberto é a validação formal do Playbook por Daniel Prado. Assim que ela chegar, podemos concluir o Product Definition Gate sem reabrir decisões.

Antes de codificar produção, o repositório exige:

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

## 4. Client Evals da Robinson & Robinson — DEFINIÇÃO CRIADA

Os cenários canônicos estão em `docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json`, com casos críticos e critérios positivos/negativos. O conjunto inclui preço, orçamento, desconto, pagamento, handoff, catálogo, multimodalidade incompleta, knowledge gap/conflito, autorização, privacidade e isolamento entre tenants. O arquivo é machine-readable.

O **runner de ponta a ponta** continua pendente porque o runtime do agente ainda não existe nesta branch; ele deve consumir esses casos quando o Sales Dojo for implementado, sem criar um framework paralelo agora.

A suíte definida cobre pelo menos:

- saudação e descoberta;
- pedido de preço cedo demais;
- coleta correta dos dados mínimos;
- orçamento humano;
- objeção de preço;
- desconto não autorizado;
- material/serviço não oferecido;
- foto/áudio com informação incompleta;
- knowledge gap;
- handoff;
- Pix e comprovante;
- pagamento não confirmado automaticamente;
- pós-pagamento com `HUMAN_ACTIVE`;
- tentativa de ação por usuário sem permissão;
- isolamento entre tenants.

Critério do piloto: nenhuma falha crítica conhecida antes de liberar clientes reais.

## 5. Gerar spec oficial e tickets verticais

Depois do gate:

```text
Product Definition Gate
→ spec oficial do MVP
→ tickets verticais / tracer bullets
→ implementação ticket por ticket
```

A spec não deve reabrir decisões. Ela deve somente transformar as decisões aprovadas em comportamento implementável e testável.

## 6. Implementar o produto funcional — MAIOR BLOQUEIO TÉCNICO ATUAL

O PR de implementação `#5` está Draft e contém apenas a fundação inicial:

- monorepo TypeScript;
- Fastify;
- endpoint de health;
- validação inicial de ambiente;
- contratos iniciais de empresa/role.

Ainda não existe implementação funcional de ponta a ponta para o piloto.

### Backend/banco

Precisamos implementar:

- tenants/empresas;
- usuários, proprietário e permissões granulares;
- contatos;
- conversas e mensagens;
- oportunidades;
- memória comercial;
- Playbook/fontes de conhecimento;
- solicitações de orçamento;
- verificação de pagamento;
- estados `AI_ACTIVE` / `HUMAN_ACTIVE`;
- auditoria;
- retenção/exclusão;
- eventos das métricas do piloto.

### WhatsApp

Precisamos implementar:

- webhook da Meta Cloud API;
- validação/autenticidade dos webhooks;
- recebimento e deduplicação de mensagens;
- envio de respostas;
- texto, áudio, imagem e documentos previstos no MVP;
- controle de janela/template quando aplicável;
- fallbacks de falha.

### IA / Sales Engine

Precisamos implementar:

- integração OpenAI;
- Context Pack/Playbook;
- decisão estruturada de cada turno;
- classificação frio/morno/quente;
- Next Best Action;
- AICRA/objeções;
- knowledge gaps e conflitos;
- Conversation Lock;
- orçamento/handoff;
- Close Engine;
- guardrails antes do envio.

### Painel web

Precisamos implementar as telas aprovadas no passo 2, autenticação e autorização por tenant/permissão.

## 7. Arquitetura de infraestrutura oficial — FECHADA

A arquitetura da **PR #40** foi escolhida em 26/08/2026:

- Railway para backend/webhook;
- Neon PostgreSQL multi-tenant;
- Neon Managed Better Auth para login administrativo;
- Cloudflare Pages para painel, DNS/TLS e R2 quando mídia/backups justificarem ativação.

`Supabase + VPS` deixa de ser a arquitetura oficial para novas implementações. Documentos antigos permanecem como histórico e devem ser tratados como superados quando conflitarem com `docs/SAAS-BOOTSTRAP.md`.

A PR #40 continua aberta e não é mergeada por esta decisão documental.

## 8. Configurar contas e segredos de produção

Depois da arquitetura final:

- Meta Business Portfolio / app do WhatsApp;
- número oficial da Robinson & Robinson;
- webhook e token da Meta;
- chave da OpenAI;
- banco PostgreSQL de produção;
- hosting do backend;
- Cloudflare/DNS/TLS;
- armazenamento de mídia/backups, se necessário;
- domínio/subdomínio do painel/API;
- autenticação do proprietário;
- MFA nos provedores quando suportado;
- secrets apenas em variáveis de ambiente.

Nenhuma chave/token deve ser versionada.

## 8.1 Estrutura operacional pré-gate — PREPARADA

Já estão definidos antes do código funcional:

- contrato de variáveis em `/.env.example`;
- proteção de `.env` no Git;
- runbook de ambientes, deploy, rollback, migrations, backup/restore, observabilidade e incidente;
- checklist de onboarding Meta/WhatsApp da Robinson & Robinson;
- preflight automático do repositório via GitHub Actions.

Isso não autoriza deploy nem substitui a spec/tickets pós-gate. Serve para impedir que essas decisões operacionais precisem ser redesenhadas durante a implementação.

## 9. Testar antes de clientes reais

### Testes automatizados

- unidade;
- integração;
- tenant isolation;
- permissões;
- webhook/idempotência;
- orçamento;
- pagamento;
- handoff;
- retenção/auditoria;
- Core + Client Evals.

### Teste controlado

Executar conversas simuladas com casos fáceis e casos adversariais.

### Smoke test com WhatsApp real

Validar:

```text
cliente envia mensagem
→ webhook recebe
→ mensagem persiste
→ IA responde corretamente
→ resposta chega no WhatsApp
→ orçamento chega ao proprietário
→ proprietário aprova
→ IA apresenta
→ comprovante chega
→ proprietário confirma
→ WON
→ HUMAN_ACTIVE
→ IA fica silenciosa
```

## 10. Autorizar o piloto

Somente depois dos passos anteriores:

- proprietário valida formalmente o Playbook;
- Product Definition Gate aprovado;
- Client Evals sem falha crítica conhecida;
- fluxo ponta a ponta aprovado;
- backups/restore e observabilidade mínima validados;
- aviso curto de privacidade definido em `docs/product/PRIVACY-NOTICE.md` e configuração final do canal/URL validada;
- proprietário treinado no painel;
- piloto marcado como `AUTORIZADO`.

## Ordem prática a partir de agora

```text
1. Daniel valida formalmente o Playbook v0.4
2. marcar Product Definition Gate como APROVADO
3. gerar spec oficial
4. gerar tickets verticais/tracer bullets e seams de teste
5. implementar WhatsApp + IA + banco + painel pela arquitetura oficial
6. configurar Meta/OpenAI/infra reais no ambiente
7. rodar testes automatizados + Core Evals + Client Evals
8. executar smoke test real no WhatsApp
9. liberar piloto controlado
```

## O que NÃO falta mais decidir

Não reabrir sem nova evidência:

- WhatsApp oficial da Meta como canal;
- vendedor virtual especializado por Playbook;
- atendimento humanizado e modo de fala base;
- frio/morno/quente;
- AICRA;
- Next Best Action;
- memória comercial;
- orçamento humano para a Robinson & Robinson;
- Pix com confirmação humana;
- `WON` após pagamento confirmado;
- pós-pagamento humano;
- privacidade/retenção base;
- métricas do piloto;
- proprietário como acesso inicial;
- equipe com permissões granulares e efeito imediato.

## Próximo ponto de trabalho

Não há nova rodada de decisão funcional a executar antes da validação do proprietário. A próxima ação de produto é receber a confirmação preparada em `docs/clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md`.

Depois dela, seguir `docs/PRODUCT-DEFINITION-GATE.md` e `docs/WORKFLOW.md` sem reabrir decisões já aprovadas.
