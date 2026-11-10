# Candidatos: audits

Fontes lidas: os 58 documentos de `docs/audits/`, incluindo o subdiretório `evidence`, com datas e referências de PR, issue e commit recuperadas pelo histórico Git local.

### Tom global curto e humano em qualquer segmento

- kind: preference
- true_on: 2026-09-14
- sources: PR #114
- supersedes: none
- tags: whatsapp, tom, motor

Em 14/09/2026 o Brian definiu o tom padrão do Motor para qualquer segmento e etapa: acolhimento breve e específico, resposta útil e um único próximo passo quando fizer sentido. A resposta prefere uma bolha curta e dispensa bordões automáticos como "Legal!". Termos internos como Playbook, Motor, Context Pack e tenant não aparecem espontaneamente ao cliente.

### Guardrail de estilo roda no envio real com reparo determinístico

- kind: decision
- true_on: 2026-09-14
- sources: brnprotagonist/Modelo-Chat-Bot@70e0333, brnprotagonist/Modelo-Chat-Bot@14208fb
- supersedes: none
- tags: whatsapp, estilo, guardrail

Em 14/09/2026 o guardrail de estilo passou a rodar em `validateSalesDecision` antes do envio real, não só nos evals. O schema tolera até três bolhas para que a violação chegue ao reparo em vez de virar silêncio. Em 15/09/2026 o runtime passou a redistribuir deterministicamente o texto quando a única falha era uma bolha acima do limite, sem terceira chamada de IA. O reparo existe porque rejeitar por formatação deixava o cliente sem resposta.

### Memória comercial vive no resumo da oportunidade

- kind: decision
- true_on: 2026-09-14
- sources: brnprotagonist/Modelo-Chat-Bot@7edd6d6
- supersedes: none
- tags: memoria, banco, privacidade

Em 14/09/2026 a memória persistente do contato passou a viver no resumo estruturado da oportunidade, reaproveitando a retenção de 12 meses, sem tabela nova. Cada item carrega `trust: CUSTOMER_DERIVED_UNTRUSTED`, porque memória nasce de conteúdo do cliente e nunca vira instrução. A memória fica limitada a 12 fatos e 500 caracteres por valor, prefere o valor mais recente da mesma chave e descarta conteúdo ligado a documento, credencial, pagamento, preço, orçamento ou desconto. O fluxo de retenção já existente apaga a memória junto com a memória comercial.

### Retrieval do Playbook usa só o turno atual

- kind: constraint
- true_on: 2026-09-14
- sources: brnprotagonist/Modelo-Chat-Bot@7edd6d6
- supersedes: none
- tags: playbook, context-pack

Em 14/09/2026 o retrieval do Playbook passou a considerar apenas o turno atual, definido como as mensagens inbound desde a última resposta outbound. Apenas texto do cliente, transcrição e fatos visíveis escolhem a fonte oficial; inferências e incertezas continuam no Context Pack para raciocínio, mas não disputam a fonte. O `whatsapp_user_id` saiu do Context Pack, que leva só o nome do contato quando disponível.

### Nenhuma camada nova sem medição real

- kind: preference
- true_on: 2026-09-14
- sources: brnprotagonist/Modelo-Chat-Bot@7edd6d6
- supersedes: none
- tags: arquitetura, custo

Em 14/09/2026 o Brian descartou tabela de memória nova, vector database, framework multi-agent, Langfuse ou DeepEval em produção e dependência nova de runtime. Esses itens só entram se uma medição real justificar. O critério vale como padrão para propostas futuras de arquitetura.

### Painel chama a API no próprio domínio

- kind: decision
- true_on: 2026-09-15
- sources: brnprotagonist/Modelo-Chat-Bot@fba45c8
- supersedes: none
- tags: painel, auth

Em 15/09/2026 o painel deixou de chamar a API em outro domínio: um Pages Worker encaminha `/api/*` e o build usa a origem do próprio painel. O cookie de sessão passa a ser first-party e o navegador deixa de perdê-lo entre o `sign-in` e o `/api/me`. O proxy existe só para o painel; webhook Meta e healthchecks seguem direto no backend.

### Deploy técnico não autoriza piloto

- kind: constraint
- true_on: 2026-09-16
- sources: issue #80
- supersedes: none
- tags: piloto, autorizacao

Em 16/09/2026 a auditoria registrou que deploy técnico não autoriza o piloto real. A issue #80 concentrava os gates humanos e a conexão do número real era um passo separado, com autorização própria. Publicar infraestrutura não abre atendimento a cliente.

### Sales Brain passa a rodar em Eve

- kind: decision
- true_on: 2026-09-22
- sources: PR #154
- supersedes: external: Motor conversacional rodava no runtime direto anterior, com GPT Luna/OpenAI
- tags: ia, runtime

Em 22/09/2026 o runtime conversacional migrou para Eve como harness single-agent, mantendo Meta, tenants, Context Pack, oportunidade, aprovação, pagamento e guardrails no backend. Cada turno recebe só o Context Pack e devolve a `SalesTurnDecision` estruturada. A sessão do Eve é descartada no fim do turno e o estado durável fica no Pulso. Eve e API dividem o mesmo serviço para não criar custo fixo novo, e o runtime anterior continuava disponível por variável para rollback.

### Playbook ativo tem precedência sobre o contexto antigo

- kind: constraint
- true_on: 2026-09-22
- sources: PR #151
- supersedes: none
- tags: playbook, context-pack

Em 22/09/2026 uma saudação vaga retomou contexto de oficina mecânica criado sob o Playbook anterior. A correção derivou `playbook_changed_since_opportunity_started` e ensinou o Motor a dar precedência ao Playbook atual para identidade, escopo, produto, regras e próxima ação. Histórico só permanece como fato auxiliar quando continua compatível com o Playbook atual.

### Trinta minutos encerram a sessão, não o contexto

- kind: decision
- true_on: 2026-09-22
- sources: PR #148
- supersedes: none
- tags: sessao, whatsapp

Em 22/09/2026 o Brian definiu que 30 minutos de inatividade são apenas limite técnico de sessão. A mensagem fixa perguntando se o contato quer continuar ou começar outro assunto deixou de ser criada. O Sales Brain recebe o contexto comercial do contato e a mensagem atual para decidir a retomada.

### Migration roda no preDeploy e nunca no start

- kind: decision
- true_on: 2026-09-22
- sources: brnprotagonist/Modelo-Chat-Bot@e956ff5
- supersedes: none
- tags: deploy, migrations

Em 22/09/2026 o webhook quebrou porque a API subiu sem aplicar a migration que criava `conversation_jobs.retry_count`. A prevenção foi mover as migrations para o preDeploy, via `release:migrate-and-check`, e versionar a configuração da hospedagem com healthcheck em `/readiness`. O start da API nunca aplica migration.

### Drift de documentação era a causa raiz da qualidade ruim

- kind: finding
- true_on: 2026-09-22
- sources: issue #156
- supersedes: none
- tags: docs, governanca

Em 22/09/2026 a auditoria de consenso concluiu que o problema mais grave não era dependência sobrando, e sim drift de documentação: snapshots de fases diferentes com autoridade e alguns afirmando o oposto do estado atual. A correção reduziu a autoridade dos documentos históricos, marcou research, audits e plans como evidência e criou um snapshot canônico. A lição durável é que documento antigo não pode instruir tarefa nova.

### Qualidade humana é avaliada no modelo real

- kind: decision
- true_on: 2026-09-22
- sources: issue #156
- supersedes: none
- tags: evals, qualidade

Em 22/09/2026 os gates passavam com resposta correta, porém fria, porque o conjunto de estilo era validado só estaticamente. A correção levou a humanização para o runtime real da Robinson com cinco cenários críticos. Estilo virou comportamento testável, não exemplo estático.

### Uma geração paga por turno normal

- kind: decision
- true_on: 2026-09-23
- sources: PR #181
- supersedes: Guardrail de estilo roda no envio real com reparo determinístico
- tags: custo, ia

Em 23/09/2026 `acceptSalesDecision` deixou de regenerar decisão por falha de schema ou estilo. O runtime agêntico passou a exigir o opt-in explícito `ALLOW_AGENTIC_SALES_RUNTIME=1`, além de `SALES_AGENT_RUNTIME=eve`. Reparo comum de estilo é local e determinístico, e decisão que continua inválida é rejeitada sem nova inferência. A medida cortou cerca de 76% das chamadas de geração observadas no padrão anterior.

### Eval pago exige flag explícita

- kind: constraint
- true_on: 2026-09-23
- sources: issue #180
- supersedes: none
- tags: evals, custo

Em 23/09/2026 o pico de créditos do AI Gateway veio de baterias de eval rodando com a credencial real, não de áudio nem de conversa normal. Os runners pagos passaram a exigir `ALLOW_BILLABLE_EVALS=1` antes de usar o Gateway. Rodar o teste determinístico primeiro e a bateria paga uma vez no fim virou o procedimento.

### Primeiro atendimento simulado sem apagar dados

- kind: procedure
- true_on: 2026-09-23
- sources: PR #160
- supersedes: none
- tags: teste, context-pack

Em 23/09/2026 o modo de primeiro atendimento foi implementado por `SALES_TEST_FIRST_CONTACT_SINCE` mais a allowlist de teste. Ele oculta nome, memória, resumo, quote e histórico anteriores ao corte no Context Pack, sem remover nada do banco. Remover a variável restaura o comportamento normal. O modo exige a allowlist, então não liga por acidente.

### Geração obsoleta não salva nem envia

- kind: constraint
- true_on: 2026-09-23
- sources: PR #167
- supersedes: none
- tags: concorrencia, whatsapp

Em 23/09/2026 uma resposta antiga podia sair depois de a foto ou a mensagem nova já ter chegado. O backend passou a exigir que `conversation_jobs.generation` continue igual à geração reclamada ao salvar a decisão e imediatamente antes do envio. Claim obsoleto libera `processing_generation`, `claim_token` e `lease_until`.

### Orçamento nasce de REQUEST_QUOTE, sem string de estágio

- kind: decision
- true_on: 2026-09-23
- sources: PR #175
- supersedes: none
- tags: orcamento, worker

Em 23/09/2026 a Solicitação de Orçamento era descartada porque o código exigia literalmente o estágio `QUOTE_READY`, enquanto o modelo escrevia texto descritivo. A criação passou a depender de `REQUEST_QUOTE` com zero campos obrigatórios faltando. Campos faltando continuam bloqueando a solicitação.

### Ritmo humano com 140 caracteres por bolha

- kind: decision
- true_on: 2026-09-23
- sources: PR #157
- supersedes: Guardrail de estilo roda no envio real com reparo determinístico
- tags: whatsapp, estilo

Em 23/09/2026 o contrato do Motor caiu para no máximo 140 caracteres por bolha. Travessão é bloqueado antes do envio e bolha com vários pontos finais entra em reparo. Reação ou explicação seguida de pergunta prefere duas bolhas curtas, e o reparo deixou de forçar bolha única fora de handoff. Handoff continua em uma única mensagem curta.

### Eve econômico sem skills nem tools

- kind: decision
- true_on: 2026-09-24
- sources: issue #187
- supersedes: none
- tags: ia, custo

Em 24/09/2026 o Eve passou a rodar com zero skills, zero tools e zero subagents, e as regras de discovery, objections, closing e returning-customer foram consolidadas na instrução estática. `defaultTools: false` continuou ativo e `maxInputTokensPerSession: 1` limitou a sessão a uma chamada bem-sucedida. Antes disso, cada `load_skill` custava uma inferência extra. O runtime e o modelo continuaram os mesmos.

### Recorte de escopo vale também na persistência

- kind: decision
- true_on: 2026-09-24
- sources: PR #185
- supersedes: none
- tags: oportunidade, banco

Em 24/09/2026 a IA já não recebia o contexto antigo, mas `upsertOpportunityQualification` reintroduzia fatos antigos no resumo e no snapshot da quote. Quando a oportunidade começou antes do `scopeStartedAt`, fatos, updates e sinais são reiniciados pela decisão atual, a memória comercial é preservada e `started_at` avança. O histórico bruto de mensagens não é apagado.

### Backend sai do Railway para OCI gratuita

- kind: decision
- true_on: 2026-09-25
- sources: issue #197
- supersedes: external: Backend publicado no Railway, no serviço `truthful-gentleness` de `@pulso/api`
- tags: infra, custo

Em 25/09/2026 o backend saiu do Railway para a VM OCI Always Free ARM64, com `systemd --user`, `Restart=always` e linger. API fica em `127.0.0.1:3000` e Eve em `127.0.0.1:3002`, expostos pelo túnel existente da OCI. Segredos ficam em arquivo privado de runtime na VM, fora do Git. Nenhum plano pago foi ativado.

### Endpoint público em pulso-api.araujo.pro

- kind: finding
- true_on: 2026-09-25
- sources: issue #197
- supersedes: none
- tags: infra, endpoints

Em 25/09/2026 a API passou a responder em `https://pulso-api.araujo.pro`, e o painel em `pulsoadm.pages.dev` apontou para essa origem por `PULSO_API_ORIGIN`. O callback Meta foi movido para `/webhooks/meta/whatsapp` na mesma origem e o handshake GET respondeu 200. O painel público `/api/me` respondeu 401 sem sessão, provando que o proxy alcançava a API nova.

### Ativos Meta seguem válidos

- kind: finding
- true_on: 2026-09-25
- sources: brnprotagonist/Modelo-Chat-Bot@1db3011
- supersedes: none
- tags: meta, whatsapp

Em 25/09/2026 a consulta autenticada confirmou o app `pulso`, App ID `1619050602921458`, ativo. A WABA `Pulso` respondia com account review `APPROVED` e o número estava em Cloud API com quality `GREEN`. Token do WhatsApp e Phone Number ID respondiam HTTP 200 na Graph API, e a assinatura do app para `whatsapp_business_account` tinha o campo `messages` inscrito.

### "Application has been deleted" era credencial administrativa vencida

- kind: failure
- true_on: 2026-09-25
- sources: brnprotagonist/Modelo-Chat-Bot@1db3011
- supersedes: none
- tags: meta, diagnostico

Em 25/09/2026 o erro OAuth 190 com a mensagem "Application has been deleted" apareceu na automação de cutover. O app não havia sido excluído: a credencial administrativa usada pela automação era antiga e inválida. A lição é não tratar erro de credencial administrativa como exclusão do app nem como falha de produto. O takeover humano também não altera app, WABA, número ou webhook.

### Ativos Meta só mudam com autorização explícita

- kind: constraint
- true_on: 2026-09-25
- sources: brnprotagonist/Modelo-Chat-Bot@1db3011
- supersedes: none
- tags: meta, autorizacao

Em 25/09/2026 a auditoria fixou que trocar callback ou vincular ativos da Meta exige autorização operacional explícita. A ordem segura inclui API e worker ativos, URL pública persistente, Worker do painel e callback apontando para a mesma origem. Trocar antes disso deixa o WhatsApp sem receber eventos.

### Mídia recebida por rota autenticada e tenant-scoped

- kind: decision
- true_on: 2026-09-26
- sources: PR #205
- supersedes: none
- tags: midia, seguranca

Em 26/09/2026 a mídia `STORED` passou a ser servida pelo backend em rota autenticada e limitada ao tenant. Imagem abre inline, áudio usa player nativo e documento abre pelo painel. O bucket e a object key do B2 nunca viram URL pública permanente. Mídia deletada ou fora da retenção não é servida, e a resposta usa `Cache-Control: private, no-store`.

### Status final de entrega Meta é persistido

- kind: decision
- true_on: 2026-09-26
- sources: PR #206
- supersedes: none
- tags: whatsapp, entrega

Em 26/09/2026 os callbacks `SENT`, `DELIVERED`, `READ` e `FAILED` passaram a ser persistidos por mensagem outbound. O código `131047` vira pendência `WHATSAPP_WINDOW_CLOSED` e as demais falhas viram `WHATSAPP_DELIVERY_FAILED`. Não existe retry automático de envio incerto. Orçamento com falha final volta para `APPROVED` com versão `UNCERTAIN` e sem validade ativa.

### Chaves PIX configuráveis no painel

- kind: decision
- true_on: 2026-09-26
- sources: PR #213
- supersedes: none
- tags: pagamento, painel

Em 26/09/2026 o proprietário passou a cadastrar até cinco chaves PIX, com uma padrão, em Configurações. Só a chave padrão ativa entra no Context Pack, e o Playbook continua decidindo se e quando Pix é permitido. Membro com `APROVAR_PAGAMENTOS` não altera destino financeiro, e a mudança é auditada como `PAYMENT_METHODS_UPDATED`. Sem chave configurada, o bot faz handoff em vez de inventar dados.

### Fallback determinístico no lugar da segunda inferência

- kind: decision
- true_on: 2026-09-26
- sources: PR #216, PR #222
- supersedes: none
- tags: custo, guardrail

Em 26/09/2026 uma rejeição de guardrail deixou o cliente sem resposta, porque o job terminava sem retry para não gastar de novo. O worker passou a responder por fallback determinístico: pedido de PIX recebe chave e favorecido aprovados, e as demais rejeições viram handoff curto com pendência humana. O detector de pedido de PIX normaliza acentos, aceita variações naturais e olha até os três últimos inbound. Nenhuma etapa faz segunda chamada ao modelo.

### Piloto acompanhado antes de oferta multiempresa

- kind: decision
- true_on: 2026-09-26
- sources: issue #201
- supersedes: none
- tags: piloto, produto

Em 26/09/2026 a auditoria comercial recomendou piloto acompanhado com o operador da Robinson no ambiente controlado, não liberação do número comercial para operação autônoma. Billing SaaS, onboarding self-service, CRM genérico, campanhas, multiagentes e fine-tuning ficaram fora do MVP. Cobrança manual é suficiente para os primeiros clientes.

### Go-live não exige CNPJ, e-mail automático nem billing

- kind: decision
- true_on: 2026-09-28
- sources: brnprotagonist/Modelo-Chat-Bot@24945ef
- supersedes: none
- tags: piloto, escopo

Em 28/09/2026 o gate de entrega ao operador da Robinson classificou CNPJ da empresa, envio automático de convite por e-mail e billing SaaS como não bloqueadores. O gate humano continuava na issue #80, e a ativação do tenant real era o último passo, com autorização separada. Publicar release candidata não substituía o smoke comercial completo.

### Banco é dividido por ambiente, não por tenant

- kind: constraint
- true_on: 2026-10-20
- sources: PR #251
- supersedes: none
- tags: banco, arquitetura

Em 20/10/2026 a auditoria do Neon concluiu que dividir tabelas do mesmo tenant entre projetos exigiria redesenhar transações, chaves estrangeiras, joins e autorização, porque o código usa um pool único. A divisão recomendada é por ambiente, mantendo identidade, memberships, CRM e conversas consistentes em cada um. O legado fica preservado para reconciliação e o destino novo é o ambiente da retomada.

### Homologação recomeça em projeto Neon Free novo

- kind: decision
- true_on: 2026-10-21
- sources: PR #257
- supersedes: external: Banco de produção no projeto Neon `pulso-controlled`, pausado por quota mensal
- tags: banco, neon

Em 21/10/2026 o Brian dispensou recuperar as conversas de teste e autorizou recomeçar no projeto Neon Free `Modelo-Chat-Bot`, branch `production`, com o backend existente. O projeto legado `pulso-controlled` estava pausado por quota e não foi apagado. A release publicada no corte foi `20261021-d50abdc`, com 27 tabelas e 23 migrations restauradas em PostgreSQL descartável.

### Nada de plano pago; medir a cota antes de prometer economia

- kind: constraint
- true_on: 2026-10-21
- sources: PR #257
- supersedes: none
- tags: banco, custo

Em 21/10/2026 o Brian não autorizou contratação paga do Neon. A prioridade passou a ser reduzir consultas ociosas e medir CU-h antes de tratar a economia como comprovada. Autosuspend não recupera suspensão por quota, e o console tem atraso de até uma hora.

### Painel e worker acordam a cada 15 minutos

- kind: decision
- true_on: 2026-10-21
- sources: PR #257
- supersedes: none
- tags: painel, banco

Em 21/10/2026 o painel passou a atualizar a cada 15 minutos, preservando carregamento inicial e ações explícitas. O worker ocioso também espera até 15 minutos, e novos webhooks confirmados acordam o processamento imediatamente. Retentativas e leases continuam duráveis, e o silêncio em `HUMAN_ACTIVE` não mudou. O painel pode ficar desatualizado entre ciclos porque o processamento não depende desse polling.

### Domínios públicos em dashblock.fun

- kind: finding
- true_on: 2026-10-21
- sources: PR #257
- supersedes: Endpoint público em pulso-api.araujo.pro
- tags: infra, endpoints

Em 21/10/2026 a API passou a responder em `https://pulso-api.dashblock.fun` e o painel em `https://pulsoadm.dashblock.fun`. Health, readiness e painel responderam 200 na homologação. Uma mensagem real foi recebida e respondida em duas partes, com status `DELIVERED` confirmado pela Meta. Esse registro substitui o domínio do cutover anterior.

### ADMIN e OWNER exigem identidade verificada

- kind: constraint
- true_on: 2026-10-21
- sources: PR #257
- supersedes: none
- tags: auth, permissoes

Em 21/10/2026 a auditoria do Better Auth encontrou identidade existente com e-mail ainda não verificado. Conceder ADMIN ou OWNER passou a exigir confirmação privada da identidade pelo próprio fundador. Administrador de plataforma não ganha OWNER automaticamente.

### Luna só na configuradora; Eve e DeepSeek no atendimento

- kind: decision
- true_on: 2026-10-27
- sources: PR #278
- supersedes: none
- tags: ia, modelos

Em 27/10/2026 o Meu Assistente passou a usar `openai/gpt-6-luna` apenas na configuradora, com `google/gemini-3.5-transcribe` na transcrição. O atendimento comercial continuou em Eve com `deepseek/deepseek-v4.1-flash`. A separação evita trocar o modelo do vendedor quando a configuração melhora.

### Publicação com backup, restauração comprovada e rollback

- kind: procedure
- true_on: 2026-10-27
- sources: PR #278, PR #292
- supersedes: none
- tags: deploy, backup

Em 27/10/2026 o procedimento de publicação passou a exigir dump privado, restauração conferida em banco descartável e troca atômica de symlink, com restauração automática quando a readiness falha. O ambiente anterior fica guardado com permissão 600, e o rollback não restaura banco sobre dados recentes só para reverter interface. Desde 06/11/2026 a publicação também registra CI verde e, quando a revisão independente falha, registra o limite em vez de inventar parecer.

### CRM ligado por flag, automações desligadas

- kind: decision
- true_on: 2026-10-29
- sources: PR #284
- supersedes: none
- tags: crm, flags

Em 29/10/2026 o CRM foi publicado com `CRM_ENABLED=true` como única alteração funcional no ambiente. As automações do CRM por empresa continuam desligadas por padrão até configuração explícita. As migrações do CRM são aditivas, e a recuperação restaura ambiente e symlink sem desfazer as tabelas.

### Contatos em tema escuro dentro do painel

- kind: decision
- true_on: 2026-11-05
- sources: brnprotagonist/Modelo-Chat-Bot@39e41e7
- supersedes: none
- tags: painel, tema

Em 05/11/2026 a área de Clientes foi publicada com paleta escura enquanto o restante do painel seguia claro. A base tinha só a empresa de homologação, slug `pulso-homolog`, ativa e com um proprietário. A verificação conferiu dois contatos na ficha e no diretório comercial, sem inferência nem mensagem externa.

### Painel inteiro em tema claro

- kind: decision
- true_on: 2026-11-06
- sources: PR #292
- supersedes: Contatos em tema escuro dentro do painel
- tags: painel, tema

Em 06/11/2026 o Brian aprovou o painel claro, e a área de Clientes perdeu a exceção escura. O build aplica tema e `color-scheme` claros mesmo com preferência escura salva, mantendo a logo oficial. A troca foi atômica, só com `apps/web/dist`, sem reiniciar a API nem rodar migration.

### Oportunidades sai da navegação e Configurações vai para a engrenagem

- kind: decision
- true_on: 2026-11-06
- sources: PR #295
- supersedes: none
- tags: painel, navegacao

Em 06/11/2026 a área autônoma Oportunidades saiu da navegação porque o CRM já cobre os dados. Configurações virou uma engrenagem ao lado do nome da empresa, inclusive no editor do Assistente. Faixas redundantes, contadores repetidos e descrições sem uso operacional foram retirados, mantendo avisos reais de erro e o retorno à administração.

### Runtime de banco restrito substitui o papel privilegiado

- kind: decision
- true_on: 2026-11-07
- sources: PR #300
- supersedes: none
- tags: banco, seguranca

Em 07/11/2026 a auditoria mostrou que o runtime publicado tinha BYPASSRLS, CREATEDB, CREATEROLE e propriedade das tabelas, o que anulava o RLS em contatos, mensagens e memberships. A decisão foi separar migrator e runtime: o runtime usa LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB e NOCREATEROLE, sem ownership. O startup passa a recusar identidade privilegiada. Em 09/11/2026 a produção passou a rodar como `pulso_runtime`.

### Não reescrever a aplicação; piloto acompanhado

- kind: decision
- true_on: 2026-11-07
- sources: issue #299
- supersedes: none
- tags: produto, arquitetura

Em 07/11/2026 a auditoria concluiu que a base é aproveitável e que não há motivo demonstrado para reescrever a aplicação ou adicionar infraestrutura de agentes. A recomendação é piloto acompanhado depois de fechar os gates operacionais, antes de vender oferta multiempresa autônoma. Redis, Kafka, microserviços e novo orquestrador não têm necessidade comprovada.

### Ledger de consumo de IA por empresa

- kind: decision
- true_on: 2026-11-07
- sources: PR #307
- supersedes: none
- tags: custo, ia

Em 07/11/2026 o runtime do WhatsApp ainda não tinha ledger nem orçamento de IA por empresa. A decisão foi criar ledger por tentativa, tenant e modelo, com reserva atômica, teto mensal, aviso e pausa segura. O limite entregue é de consultas da aplicação, e custo ausente permanece desconhecido, sem estimativa de tokens.

### Histórico de conversa paginado por cursor

- kind: decision
- true_on: 2026-11-08
- sources: PR #310
- supersedes: none
- tags: painel, historico

Em 08/11/2026 o histórico passou a ter páginas anteriores com cursor estável, autorização por página e seleção e sessão preservadas. Mídia expirada sai da página e não é reidratada. As listas de clientes e conversas continuam precisando de paginação própria, que é fatia separada.

### Backup diário cifrado com restauração comprovada

- kind: procedure
- true_on: 2026-11-09
- sources: PR #312
- supersedes: none
- tags: backup, operacao

Em 09/11/2026 o backup diário foi habilitado às 03h15 de America/Sao_Paulo, com retenção de 7 dias no prefixo próprio do B2. O pacote leva banco e configuração, é cifrado com GPG e assinado com Ed25519, e o upload só registra sucesso após HEAD e GET com SHA-256. Um monitor horário degrada a readiness quando o backup falha ou passa de 26h. A chave privada de recuperação fica fora do servidor, e a restauração foi comprovada em PostgreSQL descartável.

### Release ativa 20261109-audit-ops-311

- kind: finding
- true_on: 2026-11-09
- sources: PR #312
- supersedes: none
- tags: release, producao

Em 09/11/2026 a release ativa passou a ser `/opt/pulso/releases/20261109-audit-ops-311`, com aplicação `bbcad561f8d4824c06ad7742bdc56180cf0528d9`. O runtime de banco é `pulso_runtime`; API e Eve rodam como `pulso-api` e o painel como `pulso-panel`. A base tem 41 tabelas e 35 migrations. Eve segue em `deepseek/deepseek-v4.1-flash` e a configuradora em `openai/gpt-6-luna`.
