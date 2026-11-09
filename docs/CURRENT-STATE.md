# Estado atual da Pulso

## Auditoria publicada e validada em 09/11/2026

Aplicação ativa bbcad561f8d4824c06ad7742bdc56180cf0528d9, publicação consolidada às 13h44 de Brasília na release /opt/pulso/releases/20261109-audit-ops-311. O conjunto auditado de Clientes, jornada do assistente, consumo de IA, interação do CRM e histórico paginado está publicado. API, Eve, painel e acesso real do proprietário foram conferidos; 35 migrações e 41 tabelas verificadas. Os registros antigos abaixo descrevem os artefatos de suas respectivas datas.

O processo público usa pulso_runtime e usuários de sistema separados, sem credenciais administrativas ou acesso a sudo/Docker/escrita no código. Perfis/catálogos, modelos Eve/DeepSeek e configuradora Luna e flags usadas foram preservados. CI da aplicação publicada: 482 testes, 37 avaliações e 117 cenários de navegador, todos aprovados.

Backup externo diário às 03h15 de America/Sao_Paulo, retenção 7 dias no prefixo próprio e monitor horário habilitados. A cópia foi baixada e descriptografada no computador do proprietário e restaurada em PostgreSQL 18 frio, com contagens e fingerprints iguais. O armazenamento atual não é imutável contra exclusão por quem controla o bucket B2.

[Registro de publicação, correções e limites](audits/2026-11-09-production-rollout.md). [PR #312](https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/312). A coexistência do WhatsApp Business continua em etapa separada, em standby; nenhum merge compartilhado foi realizado.

## Ordem de desenvolvimento acordada em 07/11/2026

O proprietário autorizou continuar as frentes de evolução. Em 08/11/2026, separou a coexistência do WhatsApp Business em uma etapa própria, em standby: [escopo e critérios](engineering/WHATSAPP-COEXISTENCE-STAGE.md). A sequência de trabalho é concluir a melhoria da ficha de Clientes, consolidar a jornada de configurar/revisar/testar/ativar o assistente e implementar controles de consumo de IA. As entregas devem preservar os fluxos comerciais, isolamento e validação integrada.

A issue #301 continua Clientes sobre a base auditada do PR #300: histórico consultado somente para o contato selecionado e próxima ação já persistida para oportunidades em aberto. Publicada no corte auditado de 09/11/2026. A ficha/lista existentes são reaproveitadas; não há nova inferência nem envio nessa entrega.

A issue #303 consolida a jornada do assistente em quatro atalhos: configurar, revisar, testar e publicar. O teste explícito identifica somente a revisão salva que recebeu uma resposta válida na sessão atual; editar ou salvar outra revisão invalida a indicação. A confirmação do proprietário para publicar permanece separada. [Detalhes e prévia](engineering/ASSISTANT-JOURNEY.md). Publicada no corte auditado de 09/11/2026.

A issue #305 acrescenta medição por consulta e teto mensal configurável pelo proprietário em Configurações da empresa. Zero pausa novas consultas; intake e atendimento manual permanecem disponíveis, com pendência de consumo somente no painel. Custo ausente continua desconhecido e o limite de consultas não equivale a teto financeiro estrito. [Implementação e provas](engineering/AI-USAGE-IMPLEMENTATION.md). Publicada no corte de 09/11/2026, com migração0035 aplicada e verificada em produção.

A issue #306 corrige o arraste por toque do CRM após resize e a sinalização de carregamento de Pendências, além de isolar fixtures e aguardar callbacks de teste no encerramento. A suíte Windows passou 112/112 cenários sem retries. [Causas e provas](engineering/WINDOWS-E2E-STABILITY.md). Publicada no corte auditado de 09/11/2026.

A issue #308 acrescenta páginas de até100 mensagens anteriores com cursores estáveis, autorização em cada página e navegação com posição de leitura preservada. Falhas temporárias mantêm a página; perda de acesso limpa o histórico privado, e expiração remove a prévia de mídia. [Implementação e provas](engineering/CONVERSATION-HISTORY-IMPLEMENTATION.md). Publicada no corte auditado de 09/11/2026; não integra coexistência.

O [fechamento técnico da auditoria em 08/11](audits/2026-11-08-pulso-audit-closeout.md) consolida entregas, validações, dependências dos PRs e os gates de publicação. O conjunto candidato passou456 testes, 37 avaliações e117 E2E Windows sem retries; 35 migrações e restauração de 41 tabelas aprovadas no laboratório.

Os registros de produção abaixo continuam válidos para os artefatos indicados. Em09/11, o proprietário autorizou a implantação auditada e sua rotina de recuperação. Esse corte não inclui merge compartilhado nem coexistência.


## Painel clean publicado em 06/11/2026

Frontend f94fd09 publicado após aprovação da prévia. Atendimento com abas Conversas/Pendências, cinco áreas, ficha recolhível e revisão editorial. CI completa: 365 testes, 37 avaliações e 91 cenários de navegador aprovados. API e banco permanecem na release 20261105-clientes-288; somente dist foi trocado, sem reinício. Conferência pública autenticada e móvel concluída. [Registro operacional](audits/2026-11-06-painel-editorial-production.md).

## Clientes e dados publicado em 05/11/2026

Após autorização do proprietário, release ativa 20261105-clientes-288, aplicação 5e5a398b46f4200a2bebb5d8b1a46471ec53ebbd, publicada aproximadamente às 19h05 de Brasília. Clientes reúne a ficha canônica do CRM, busca por telefone formatado e etiqueta, conversa e histórico comercial, com paleta escura na área de contatos.

A única empresa na base de produção é Pulso - Homolog. Backup/restauração e migração candidata aprovados antes do corte. As 33 migrações estão aplicadas. API, banco, painel e Eve saudáveis; sessão real de proprietário e navegação da ficha para a conversa conferidas no Brave. Perfis, catálogos e modelos preservados. Coexistência em standby. [Registro operacional](audits/2026-11-05-clientes-production.md).


## Kanban validado pelo proprietário em 03/11/2026

Após testar a publicação `20261103-crm-kanban-interaction-283`, o proprietário confirmou: “o kanban ficou ótimo” e pediu avançar para as próximas funcionalidades. O aceite refere-se ao Kanban publicado; não declara validação de todas as demais frentes do SaaS. Meu Assistente continua validado e a coexistência do WhatsApp permanece em standby, conforme decisão anterior. A próxima frente será escolhida entre as prioridades restantes da Issue #244, com critérios e entrega próprios.

## CRM — Kanban imediato publicado em 03/11/2026

Release ativa `20261103-crm-kanban-interaction-283`, aplicação `932d0e328db1983350d8cbcd094347c73b705085`, publicada às 13h57 de Brasília após autorização explícita. Kanban simplificado, movimento imediato com confirmação por cartão e arraste animado; contatos ficam em Clientes. Backup/restauração de 39 tabelas e 31 migrações aprovados. API, banco, painel e Eve saudáveis; acesso público e bundle conferidos no Brave. Movimento de exemplo persistido e revertido, sem alterar entidades comerciais reais. Perfis, catálogos, ambiente e modelos preservados. Zero inferências, envios ou merge. [Registro operacional](audits/2026-11-03-crm-kanban-interaction-production.md).

## CRM — colunas prontas publicadas em 03/11/2026

Release ativa `20261103-crm-ready-board-283`, aplicação `c56a6d7ddb21e79f2a41381da2789a6412fc81a1`, publicada às 11h48 de Brasília após autorização explícita. Migração 0032 aplicada após backup/restauração verificados. API, banco, painel e Eve saudáveis; painel público e sessão real de proprietário conferidos no Brave. Cinco colunas e cinco cartões de demonstração disponíveis em Pulso - Homolog, com movimentação persistida verificada sem alterar entidades comerciais reais. Perfis, catálogos e modelos preservados; nenhuma nova inferência, mensagem de WhatsApp ou merge. [Registro operacional](audits/2026-11-03-crm-ready-board-production.md).

## CRM — candidata pronta para validação e autorização de publicação

Em 30/10/2026, o proprietário pediu concluir os testes e avisar antes de subir. A candidata adiciona funil padrão com cinco colunas, arraste por mouse/toque/teclado, classificação por decisão comercial aceita e exemplos persistentes isolados. Ensaio real Eve/DeepSeek: uma chamada, QUENTE + REQUEST_QUOTE → Proposta, sem envio ou escrita no banco. A migração 0032 continua restrita aos testes. A release ativa permanece `20261029-crm-layout-c-283` / `3884202`; não confundir esta candidata com publicação realizada. [Comportamento e evidências](engineering/CRM-READY-BOARD.md).

## CRM — layout C publicado em 29/10/2026

Release `20261029-crm-layout-c-283`, artefato `38842025217b6579ab281ea21799c70abad3470d`, publicada às 16h03 de Brasília para teste do proprietário. CRM habilitado; automações por empresa continuam optativas e desligadas por padrão. API, banco, painel e Eve responderam HTTP 200 internamente; painel e API públicos também responderam HTTP 200, com login conferido no Brave. Perfis, catálogos e modelos preservados. Sem merge ou envio de WhatsApp. O teste autenticado de produção aguarda o proprietário. [Registro operacional](audits/2026-10-29-crm-layout-c-production.md).

## Meu Assistente validado pelo proprietário

Após testar a release `20261028-assistant-publication-280`, o proprietário confirmou: “certo, agora está funcionando”, declarou a função validada e autorizou avançar para WhatsApp coexistente e ativação do bot. Essa validação substitui a pendência de aceite funcional do Meu Assistente. Não comprova coexistência: o PR #269 / Issue #267 ainda exige integração com a publicação atual, configuração Meta e ensaio real em número elegível do WhatsApp Business App.

## Meu Assistente — publicação clara e preço válido em 28/10/2026

Release ativa `20261028-assistant-publication-280`, artefato `44c6fa2efc839e21f9c19ccaf9d3ca94e07dbe9f`, verificada às 19h03 de Brasília. Corrigido falso bloqueio do valor aprovado quando o nome completo do serviço usa pontuação natural. Preservadas as rejeições de outro serviço, preço, base e duração incorretos. Revisão compacta, regras/histórico recolhidos e estado real de publicação; confirmação incerta exige consulta antes de outro POST. CI integral aprovada: 344 testes, 37 evals, 71 E2E (um retry preexistente de rolagem); 29 E2E focados no Brave sem retries. Backup/restauração, revisão e smoke comercial isolado aprovados, quatro endpoints internos HTTP 200 após corte. Versão comercial 2 do proprietário preservada; nenhum envio real de WhatsApp ou merge. [Registro operacional](audits/2026-10-28-assistant-publication-production.md).

## Meu Assistente — áudio e configuração comercial publicados em 28/10/2026

Release ativa `20261028-assistant-alignment-280`, artefato `22b491fd36d876140ad68aa5cf3462f801115e2b`, verificada às 17h12 de Brasília. Corrigida a rejeição de gravações WebM reais e adicionada preparação WAV e recuperação temporária do áudio após erro. Negócio, serviços, preços, base de cobrança, duração e regras integram o rascunho; simulador usa esse snapshot salvo e publicação/rollback ativam perfil e catálogo juntos. WhatsApp carrega a configuração publicada pelo mesmo montador de contexto. CI integral aprovada: 343 testes, 37 evals e 71 E2E (um retry no teste preexistente de rolagem); 32 cenários focados no Brave sem retries. Smoke real de três chamadas aprovado: áudio português → Luna → atendimento com preço correto. Backup restaurado e migração candidata aprovados, quatro endpoints HTTP 200 após corte. Sem merge ou mudança dos dados comerciais do proprietário. [Registro operacional](audits/2026-10-28-assistant-alignment-production.md).

## Meu Assistente — contexto comercial publicado em 28/10/2026

Release ativa `20261028-assistant-context-280`, artefato `758e6d080a1a1099d3573eb1d6811aed4c02414f`, verificada às 14h13 de Brasília. O teste real e o atendimento aproveitam a necessidade já informada, preservam o assunto em respostas de volume e avançam para proposta/humano segundo o Playbook. Sem IA adicional e com retries do adapter direto desativados. CI integral aprovada: 325 testes, 37 evals e 69 E2E; smoke real final de uma chamada Eve/DeepSeek e revisão independente aprovados. Backup restaurado, serviços ativos e quatro endpoints internos HTTP 200 após corte. Sem merge ou publicação de dados comerciais do proprietário. [Registro operacional](audits/2026-10-28-sales-context-production.md).

## Meu Assistente — teste real e conversa contextual em 28/10/2026

Release ativa `20261028-assistant-real-ai-280`, artefato `98a81b0a605bcb8b628513cf944bdca0d24587fc`, verificado às 00h48 de Brasília. O painel oferece somente teste real com IA, com salvamento explícito do rascunho e uma consulta por envio. A configuradora preserva dados não alterados e permite perguntas específicas sobre detalhes pendentes, sem substituir respostas parciais pela pergunta composta fixa. CI integral e smoke real de duas chamadas Luna + uma Eve/DeepSeek aprovados; backup/restauração conferidos antes do corte. Saúde e acesso autenticado no Brave verificados. Modelos e regras comerciais preservados, sem publicação de dados do proprietário pelo teste. Release anterior mantida para rollback. [Registro e evidências](audits/2026-10-28-assistant-real-ai-production.md).

## Meu Assistente — tema integrado publicado em 27/10/2026

A pedido do proprietário, Meu Assistente agora acompanha o tema claro/escuro da página, preservando o studio aprovado. Release ativa `20261027-assistant-studio-theme-280`, artefato `7ffc83d2ef46f65a6c6883c5b636bde2061ad423`, verificado em produção às 19h10 de Brasília. CI integral aprovada, 27 testes focados e revisão independente aprovados. API/painel internos retornam 200, serviços ativos e acesso autenticado pelo Brave confirmam o tema no studio e nos painéis laterais. A versão `20261027-assistant-studio-280` permanece para rollback. Modelo, backend, dados e regras comerciais preservados. Registro: [publicação e ajuste de tema](audits/2026-10-27-assistant-studio-production.md).

## Meu Assistente — studio publicado em 27/10/2026

O redesenho aprovado da Issue #280 / PR #281 está ativo na OCI desde 18h18 de Brasília, release `20261027-assistant-studio-280`, artefato `b6b1014a140ebe146bb133621112582b34b4ce93`. Tela principal com chat, coleta empresarial inicial e prévia local; catálogo, resumo, ajustes e publicação em painéis laterais. CI integral, smoke real de Luna/transcrição e restauração do backup aprovados antes do corte. Saúde interna e acesso autenticado pelo Brave verificados após publicação. Eve permanece em DeepSeek; nenhuma configuração comercial foi publicada pelo smoke. Release anterior preservada para rollback. Detalhes: [registro do studio](audits/2026-10-27-assistant-studio-production.md).

## Meu Assistente publicado em 27/10/2026

A configuradora do PR #278 foi publicada com autorização na OCI, release `20261027-configurator-276`. Chat com Luna isolada e transcrição real foram verificados no painel canônico como OWNER. Backup/restauração e migration candidata na cópia foram aprovados antes do corte. Eve continua em DeepSeek e Meta/Playbook não mudaram. Evidências e ajuste do smoke: [registro de publicação](audits/2026-10-27-assistant-configurator-production.md).

Atualizado em: **21/10/2026** (validação Neon; demais descrições históricas preservadas).

## Verificação operacional de 21/10/2026

### Ferramentas de desenvolvimento vigentes

Por decisão posterior do usuário, o desenvolvimento passa a usar Gate para operações e Codex para programação. Orca e OpenCode/OpenCoach estão retirados do workflow; configurações e skills dedicadas foram desativadas. Referências abaixo a esses executores são históricas, não instruções para retomá-los. O modelo de produção da Eve, o banco e o WhatsApp não mudam nesta alteração. Protocolo vigente: `docs/WORKFLOW.md`.

### Estado vigente após publicação às 17h18

A troca autorizada foi publicada na OCI: release `20261021-d50abdc`, commit `d50abdcd9f8756d38798e9a2638d541f67cd8252`, banco Neon Free do projeto `Modelo-Chat-Bot`. API `/health`, `/readiness` e painel públicos retornaram HTTP 200 após o corte. O worker de WhatsApp está habilitado, restrito ao testador autorizado, na empresa `Pulso - Homolog`. O Playbook neutro `homolog-20261021` está publicado, sem dados comerciais da Robinson. O teste real de recebimento e resposta pelo WhatsApp ainda aguarda mensagem do usuário.

CI da candidata aprovada no run `39666882215`. A restauração independente conferiu 27 tabelas e 23 migrations. A configuração privada anterior e a release `20261006-6c5624c` foram preservadas para rollback. Painel e worker ocioso usam intervalo de 15 minutos; webhooks acordam o processamento sem esperar esse intervalo. Economia efetiva de CU-h ainda não foi medida, e a gratuidade não é garantida. Detalhes: [registro do corte](audits/2026-10-21-neon-homolog-cutover.md).

Teste real concluído às 17h22: recebimento persistido, job processado sem erro e resposta em duas partes com status `DELIVERED` confirmado pela Meta. Isso substitui a pendência de teste descrita no parágrafo de publicação.

As subseções seguintes são histórico anterior ao corte; suas pendências de publicação, ausência de tenants e readiness 503 foram superadas pelo estado vigente acima.

### Pulso - Homolog: empresa de testes

Às 17h00 (America/Sao_Paulo), por solicitação explícita do usuário, foi criada a empresa **Pulso - Homolog**, slug `pulso-homolog`, com status `ACTIVE`, na base Neon Free nova. O número padrão da Pulso, final **4656**, foi confirmado pela Graph API (HTTP 200, nome verificado Pulso, qualidade GREEN) e associado exclusivamente a essa empresa na tabela `whatsapp_integrations`. Assertions em transação somente leitura confirmaram exatamente uma empresa com esse slug e o vínculo correto. O provisionamento ficou auditado e não concedeu `OWNER` automaticamente ao administrador da plataforma; o acesso de administração continua pelo suporte explícito ao tenant.

O número pessoal de teste informado pelo usuário, final **7588**, já está na allowlist do runtime existente. Uma configuração local protegida do operador preserva os números completos e a allowlist para o próximo corte autorizado; dados pessoais e credenciais não foram incluídos no Git. `scripts/provision-homologation.ts` reproduz o cadastro a partir de `DATABASE_URL` e `META_WHATSAPP_PHONE_NUMBER_ID`, exige administrador com e-mail verificado e recusa reassociar número pertencente a outra empresa.

Isso prepara o cadastro, mas **não ativa o atendimento público da homologação**: não houve troca de `DATABASE_URL` na OCI, deploy, mudança de webhook/WABA, publicação de Playbook ou envio de mensagem de WhatsApp. A candidata `859fc3c` ainda falhou no E2E de 401 tardio, com 48 cenários aprovados e uma instabilidade no teste de scroll. Essa validação e os gates operacionais continuam impedindo a publicação. Um ajuste adicional de refresh em `apps/web/src/app.tsx`, pertencente ao executor anterior, permanece separado do registro de provisionamento até revisão.

### Continuação: economia e acesso do fundador

Em 21/10/2026, aproximadamente 16h40 (America/Sao_Paulo), o reenvio do código pelo Managed Better Auth retornou HTTP 200. Uma transação somente leitura confirmou depois `emailVerified=true` para a identidade do fundador. O bootstrap oficial vinculou essa identidade verificada ao `PLATFORM_ADMIN`; isso não cria membership `OWNER`. Às 16h42, o usuário confirmou nesta conversa que fez login e estava tudo certo. A base nova ainda tem zero tenants. Não foram copiados dados das conversas antigas nem vinculados números Meta.

A API de validação está somente em `127.0.0.1:3001`, com `/health` e `/readiness` HTTP 200, sem adapters de WhatsApp/IA e com lifecycle desativado. O painel local está em `http://127.0.0.1:5173/`. Foi solicitado um link de definição de senha, com retorno HTTP 200, seguido da confirmação humana de login. A tela temporária de verificação foi encerrada depois da confirmação. Os auxiliares locais estão em `scripts/verify-founder-email.mjs` e `scripts/start-founder-preview.ts`; o primeiro exige `NEON_AUTH_BASE_URL`, e o segundo exige também `DATABASE_URL`, fornecidas somente ao processo, sem persistir credenciais no Git.

Os commits `ba70d63` e `a5a3509`, no PR #257, substituem os quatro pollers de três segundos por atualização automática de 15 minutos, preservando carregamento e ações explícitas. OpenCode usa `opencode/deepseek-v4.1-flash-free` como modelo principal e auxiliar do projeto. O coordenador repetiu os três testes de `auto-refresh`, o typecheck web e a verificação de whitespace, todos aprovados. O plano e suas limitações ficam em `engineering/2026-10-21-painel-15min-neon-free.md`.

**Produção pública não foi alterada:** a OCI continua na release `20261006-6c5624c`; `/health` retornou 200, `/readiness` retornou 503 com `database:error`, e `/api/me` retornou 401 sem sessão. Restam provisionamento de empresa/Meta, gates de release, backup/rollback e medição operacional de CU-h. Não tratar a API local pronta como recuperação da produção.

Orientação humana posterior nesta tarefa: as conversas existentes eram de teste e sua recuperação/backup não é requisito para a retomada. Está autorizado preparar uma base nova no Neon Free, aproveitando o projeto existente quando adequado. Isso substitui o bloqueio de continuidade das conversas registrado abaixo; login, tenant, configuração Meta, validações e autorização da versão antes da troca operacional continuam necessários. A prioridade é reduzir chamadas ociosas e comprovar o consumo.

O endpoint público `/readiness` continua HTTP 503 (`not-ready`, `database:error`). O console autenticado confirma `pulso-controlled` pausado pela franquia mensal; a organização exibe 110,54 CU-h e 0,14 GB agregados. O projeto separado `Modelo-Chat-Bot` permanece Free e exibe 0,44 CU-h / 34,47 MB. Consultas em transações somente leitura confirmaram 23 migrations, 27 tabelas públicas e RLS em 26; a única exceção é `schema_migrations`. As contagens de tenants, memberships, conversas e mensagens são zero, verificadas com papel que possui BYPASSRLS. Portanto, a continuidade dos dados ainda não foi restaurada. A porta local 3001 não aceita conexão nesta verificação. O destino não possui snapshots no console; backup independente e restauração continuam pendentes. Não houve corte, merge ou deploy. Evidências e critérios restantes: [auditoria de prontidão](audits/2026-10-21-neon-pr-readiness.md).

## Verificação operacional de 20/10/2026

A OCI executa a release `20261006-6c5624c`, com serviços ativos, mas readiness indisponível: o banco legado recebe erro PostgreSQL `53000` por quota excedida. O console confirma `pulso-controlled` pausado. O projeto `Modelo-Chat-Bot` possui uma branch, Better Auth configurado e registra 34,29 MB / 0,11 CU-h; isso não comprova migração do histórico. A API local na porta 3001 responde pronta, mas seu destino ainda precisa ser demonstrado. A candidata integrada está no PR #254, fora do runtime observado. Nenhum corte ou deploy foi feito nesta auditoria. Evidências e pendências: [validação Neon](audits/2026-10-20-neon-live-state.md).

Este arquivo responde à pergunta "o que vale agora?". Atualize-o quando runtime, modelo, ambiente controlado, Playbook ativo ou prioridade de produto mudarem.

## Precedência de fontes

Para evitar que uma pesquisa ou rollout antigo volte a virar instrução atual:

1. `AGENTS.md` define como trabalhar no repositório.
2. `CONTEXT.md` define os termos do domínio.
3. **Este arquivo** define o estado operacional atual.
4. `docs/product/` define contratos atuais do Motor e do produto.
5. O Playbook ativo define fatos, linguagem, serviços, políticas e limites do tenant.
6. `docs/specs/` e `docs/engineering/` valem quando não contradizem os itens acima.
7. `docs/research/`, `docs/audits/`, `docs/plans/` e `docs/superpowers/` são evidência/histórico datado. Não são autoridade operacional atual.

A Issue atual continua sendo a autoridade para requisitos e critérios de aceitação da tarefa em execução.

## Conceito de produto vigente

A Pulso é um **vendedor virtual especializado em WhatsApp**.

O atendimento deve parecer uma conversa comercial boa de WhatsApp:

- humano, simpático e próximo;
- curto e fácil de ler;
- carismático sem exagero;
- uma pergunta principal por vez quando uma pergunta for necessária;
- reage ao que a pessoa disse antes de partir para coleta de dados;
- no começo da descoberta, prefere perguntas abertas que deixem o cliente explicar a necessidade, sem oferecer um menu de diagnóstico cedo demais;
- quando duas perguntas forem o mesmo passo de descoberta, pode usar duas perguntas curtas com `?`, como quantidade + o que será feito; não usa `;` ou `:` para emendar perguntas;
- vende e conduz, mas não parece formulário, FAQ ou central de atendimento;
- pode usar emoji de forma leve e contextual, sem colocar emoji por obrigação;
- usa uma bolha quando a fala é simples e normalmente divide reação/explicação + pergunta em duas bolhas curtas;
- não usa travessão com o cliente e evita vários pontos finais na mesma bolha ou ponto no fim de toda mensagem por hábito;
- não despeja catálogo, serviços ou apresentação institucional em uma saudação simples;
- não finge ser uma pessoa real. Transparência sobre ser assistente virtual continua válida quando a identificação for relevante.

Segurança comercial não muda com o tom: o agente nunca ganha autoridade para inventar preço, desconto, parcelamento, prazo, disponibilidade, garantia, confirmação de pagamento ou decisão de handoff.

## Runtime atual

- Canal: Meta WhatsApp Business Platform / Cloud API.
- Backend/webhook: **OCI gratuita ARM64 existente**, administrada diretamente pelo Gate atual via SSH; API + Eve rodam em `/home/ubuntu/pulso/current` por `pulso-api.service`, com endpoint canonico `https://pulso-api.dashblock.fun`.
- Exposicao publica: **Cloudflare Tunnel** dedicado ao Pulso executado na OCI. `pulso-api.dashblock.fun` aponta para a API em `127.0.0.1:3000`; em `pulsoadm.dashblock.fun`, `/api/*` vai para a mesma API e a raiz do painel vai para `pulso-panel.service` em `127.0.0.1:4173`.
- Railway: fora do caminho operacional; o runtime de producao nao depende de servico Railway ativo.
- Gate: existe **um unico Gate operacional, o Gate atual**. O PC e usado para desenvolvimento e deploy via SSH; nao executa runtime da Pulso. O Gate antigo da OCI e seu watchdog estao desativados.
- Banco: PostgreSQL no Neon, multi-tenant.
- Identidade administrativa: Neon Managed Better Auth.
- Landing institucional: Cloudflare Pages.
- Painel ADM canonico: `https://pulsoadm.dashblock.fun`, servido diretamente pela OCI. O build usa `VITE_API_BASE_URL=https://pulsoadm.dashblock.fun`; sem sessao, `/api/me` chega a API da OCI e responde `401 unauthenticated`, confirmando o fluxo same-origin ativo.
- Mídia bruta: object storage S3 privado; Backblaze B2 é o padrão do ambiente controlado.
- Sales Brain: **Eve 0.64.0 em modo econômico**, uma sessão efêmera por turno, sem tools por padrão e limite de uma chamada bem-sucedida.
- Gateway de IA: Vercel AI Gateway.
- Modelo operacional atual: **`deepseek/deepseek-v4.1-flash`**.
- Configuração ativa: `SALES_AGENT_RUNTIME=eve`, `ALLOW_AGENTIC_SALES_RUNTIME=1`, `SALES_WORKER_ENABLED=true`.
- Reparo de estilo comum permanece determinístico no backend; o Context Pack, Playbook, memória, oportunidade, autorização, preço, pagamento e handoff continuam sob autoridade do backend Pulso.
- Hotfix #215 ativo: quando uma decisão da Eve é rejeitada por guardrail comercial, não há segunda inferência. O backend envia um fallback determinístico seguro (PIX aprovado quando explicitamente solicitado, ou handoff curto) e preserva o limite de uma chamada de IA por turno.
- Hotfix #218 ativo: o detector de pedido de PIX é compartilhado entre guardrail e fallback, normaliza acentos e considera até os 3 últimos inbound. Frases como “onde está o pix?”, “cadê o pix?” e follow-ups curtos após pedido de PIX agora usam a chave padrão aprovada sem nova inferência.
- Hotfix #221 ativo: o fallback PIX continua determinístico/econômico, mas responde em uma única bolha mais natural, com chave e favorecido aprovados e pedido curto de comprovante.

No smoke isolado de 25/09/2026, Eve completou uma inferência real pelo AI Gateway e devolveu decisão estruturada válida (`REPLY_ONLY`, `knowledge_status=SUFFICIENT`) sem persistir conversa de cliente.

## Ambiente controlado atual

O número controlado da Pulso está sendo usado para testar a experiência da Robinson & Robinson antes de conectar o número real do cliente.

- tenant: `pulso-controlled-test`;
- estado: `ACTIVE` no último smoke registrado;
- worker: ativo no teste controlado;
- Playbook ativo: `0.4-robinson-test-20260922`;
- allowlist controlada permanece obrigatória para os testes;
- callback Meta atual: `https://pulso-api.dashblock.fun/webhooks/meta/whatsapp`; a Meta confirma a assinatura `whatsapp_business_account`, preserva os 10 campos inscritos e `messages` permanece ativo; o handshake do webhook retorna HTTP 200 com challenge valido.
- WABA `Pulso` permanece `APPROVED`, app `pulso` (`1619050602921458`) inscrito, número Cloud API com qualidade `GREEN`;
- smoke real concluido em 29/09/2026: uma mensagem INBOUND chegou por `pulso-api.dashblock.fun`, o job foi processado sem erro e a resposta OUTBOUND recebeu `delivery_status=DELIVERED` da Meta. Apos o cutover para OCI, um novo smoke controlado com POST assinado no webhook publico confirmou `AI_ACTIVE`, processamento completo do job pela Eve (`processed_generation=72`) e resposta real pela Cloud API com callback `DELIVERED` da Meta.
- takeover manual em `HUMAN_ACTIVE` possui lease de atividade: após 15 minutos sem resposta humana, a conversa retorna automaticamente a `AI_ACTIVE`; cada mensagem do proprietário reinicia a janela. Mensagens do cliente recebidas durante o takeover são preservadas e a mais recente é reenfileirada quando o timeout expira. Handoffs definitivos/terminais continuam humanos;
- durante a validação de primeiro atendimento da issue #159, `SALES_TEST_FIRST_CONTACT_SINCE=2026-09-23T13:00:54.000Z` está ligado temporariamente: somente contatos allowlisted deixam de receber nome, memória, resumo, quote e histórico anteriores ao timestamp no Context Pack; desde a issue #184, o mesmo recorte também reinicia o escopo persistido da oportunidade (fatos, updates, sinais e objeção derivada) quando a oportunidade aberta começou antes do corte, sem apagar o histórico bruto ou a memória comercial preservada;
- o guard da issue #165 está ativo: se uma mensagem ou mídia nova avança a geração enquanto a IA ainda decide, a decisão antiga não pode mais ser salva nem iniciar envio;
- runtime validado em 29/09/2026 na OCI: release `238-009f124`, 21 migrations aplicadas, Eve em `127.0.0.1:3002`, API em `127.0.0.1:3000` e painel em `127.0.0.1:4173`; `pulso-api.service`, `pulso-panel.service` e `pulso-dashblock-tunnel.service` estao ativos. `/health`, `/readiness` e `https://pulsoadm.dashblock.fun` respondem HTTP 200, e `/api/me` retorna `401 unauthenticated` sem sessao. O bundle publico do painel e `index-DUrgIMr5.js` / `index-Duan6JWN.css`. O antigo `gate-oci.service`, watchdog e `oci-shared-tunnel.service` estao desativados.
- mídia recebida `STORED` pode ser aberta pelo painel via endpoint autenticado e tenant-scoped; o bucket B2 continua privado, mídia `DELETED` não é servida e o endpoint retorna `401` sem sessão.
- hotfix #209: o preview agora busca a mídia pelo `apiFetch` do painel e preserva `x-pulso-support-tenant`; isso corrige os `403` observados quando um operador Pulso acessa a conversa em modo suporte.

- Configurações de pagamento self-service estão ativas: o OWNER pode cadastrar até 5 chaves PIX e escolher uma padrão; somente a chave padrão entra no Context Pack da Eve. MEMBER, mesmo com `APROVAR_PAGAMENTOS`, não pode trocar destino financeiro; platform support autorizado pode administrar somente o tenant selecionado.
- callbacks de entrega Meta agora persistem `SENT`, `DELIVERED`, `READ` e `FAILED`; falha `131047` abre pendência `WHATSAPP_WINDOW_CLOSED`, e orçamento cuja entrega falha deixa de contar como apresentado (`UNCERTAIN`, sem `presented_at`/validade) até ação humana.
- Eve econômico está efetivamente ativo: o log de startup confirma `production-start: Eve agent ready`; o modelo é `deepseek/deepseek-v4.1-flash`.
- a Solicitação de Orçamento recuperada na issue #174 foi limpa retroativamente após a issue #184, sem chamada de IA: o snapshot pendente `eb5cb2a8-df3e-45a2-af3c-8757de235fe1` agora contém apenas fatos do atendimento atual da tapeçaria (`peca`, `servico_desejado`, `localizacao`, `foto_enviada`, `etapa_atual`) e mantém a pendência acionável aberta.

Isso **não** significa que o número real da Robinson & Robinson já entrou no piloto. A ativação do tenant/número real continua acompanhada pelas issues de rollout e pelo checklist de go-live.

## O que já não é verdade

As afirmações abaixo aparecem em documentos históricos, mas não descrevem o sistema atual:

- "GPT-5.6 Luna é o modelo atual de produção";
- "os provedores de IA ainda não foram ativados";
- "o worker controlado permanece desligado em todos os testes";
- "o backend/webhook operacional ainda está no Railway";
- "Eve está apenas como experimento/rollback e não está ativo";
- "Cloudflare R2 é o storage atual de mídia".

Quando essas frases aparecerem em pesquisa, audit, plano, PR antigo ou registro de smoke, leia-as como estado da data daquele documento.

## Desenvolvimento isolado da Pulso 2.0 — 20/10/2026

A issue #247 inicia Meu Assistente conforme #244 e PRs #245/#246: nome, três personalidades e objetivo livre persistidos como rascunho por empresa. A implementação usa `ASSISTANT_DRAFT_ENABLED=false` por padrão e não modifica o Playbook publicado nem o runtime comercial. Contrato e instruções de validação em `engineering/MEU-ASSISTENTE-DRAFT.md`. Simulador, publicação, versões e conhecimento editável continuam fora desta entrega. Nenhuma ativação, migration de produção, merge ou deploy está autorizada por esta entrega.

## Candidato de painel 15 min — 21/10/2026

A branch `integration/neon-free-ready-20261021` (PR draft #257) contém um candidato **não implantado** que remove os quatro pollers de 3 segundos do painel e agenda atualização automática a cada 15 minutos. O carregamento ao abrir/trocar telas, após mutações e o refresh explícito continuam; não há SSE, push ou polling curto por atividade/mouse. Plano e estimativa ilustrativa em [painel 15 min e Neon Free](engineering/2026-10-21-painel-15min-neon-free.md).

O `opencode.json` da mesma branch fixa `opencode/deepseek-v4.1-flash-free` como modelo principal e auxiliar do OpenCode para desenvolvimento. Isso é ferramenta de desenvolvimento, não o modelo comercial da Eve (`deepseek/deepseek-v4.1-flash`). A estimativa de 60 CU-h/30 dias é apenas aritmética com wakes de 15 minutos e autosuspensão de 5 minutos; **nenhuma economia foi medida** e não há garantia de scale-to-zero.

Continuam pendentes identidade/auth, tenant e configuração da base nova, consumo operacional em CU-h, backup/rollback, CI/E2E verdes e smoke real. O CI do HEAD pai `06272b0` já falhava em `e2e/platform-admin.spec.ts` na entrada de suporte (`pulso-support-tenant` nulo); esse caminho não foi alterado pelo candidato. Typecheck web, lint focado, Prettier e os testes de fake timers do painel e do scheduler passaram localmente. Não houve merge em `main`, deploy, cutover, mudança de WABA ou envio de WhatsApp.

## Prioridades atuais

1. **#143 — Robinson real:** concluir o rollout no tenant/número corretos quando a qualidade e o custo da conversa estiverem aprovados no teste controlado.
2. Manter o perfil de custo das issues #180/#187: Eve econômico, uma geração comercial por turno normal e sem habilitar tools/skills ou chamadas extras sem eval e autorização.
3. Dívidas de engenharia abertas (#134–#138) continuam no backlog e não devem se misturar ao ajuste de personalidade sem necessidade.
4. #80 continua como checklist humano para o piloto real; partes de preparação que descrevem worker desligado são etapas datadas/procedurais, não o estado do ambiente controlado de hoje.

## Regra para futuras mudanças

Antes de adicionar nova regra ao prompt, pergunte:

1. É um comportamento global do vendedor ou um fato do tenant?
2. Já existe uma regra equivalente no Motor, Eve ou Playbook?
3. O problema é realmente falta de instrução ou é contexto antigo/conflitante?
4. Existe um eval real que falha hoje e passará com a mudança?

Evite corrigir uma resposta ruim empilhando exceções. Prefira remover conflito, encurtar contexto e testar o comportamento observável.

## Painel claro publicado — 06/11/2026

Issue #291 / PR #292: frontend 0e74bb1216b6b5fa5d53eb942fa960a1e19d9c41 publicado em pulsoadm.dashblock.fun. Tema exclusivamente claro, inclusive Clientes, com SVG oficial e movimento CSS discreto respeitando prefers-reduced-motion. O seletor de tema e a busca global sem função foram retirados; detalhes comerciais secundários são recolhíveis. A rolagem inicial do histórico mobile espera a exibição do painel, preservando scroll manual em refresh.

Somente dist foi trocado atomicamente. A API continua na release 20261105-clientes-288, sem reinício, migração de banco ou alteração de runtime/modelos. Os commits de aplicação e frontend são acompanhados separadamente nesta publicação. Evidência e recuperação em [auditoria do painel claro](audits/2026-11-06-painel-claro-production.md). CI completo aprovado: 365 testes, 37 avaliações e 83 cenários de navegador.

## Painel objetivo e carregamento por tela — 06/11/2026

Issue #294 / PR #295: frontend 8bb55340881786e3365249f1254ed7595dfe2a38 publicado. Oportunidades não tem mais tela autônoma; Configurações é acessada pela engrenagem ao lado da empresa. Faixas redundantes foram removidas, preservando erros e suporte real. Navegação busca somente dados relevantes, cancela requests de telas abandonadas e carrega CRM/Assistente/Configurações sob demanda. /api/me revalida a sessão ao voltar à aba.

CI completo: 365 testes, 37 avaliações e 88 cenários de navegador aprovados. Entrada JavaScript cerca de 30% menor; API e runtime preservados. [Auditoria e recuperação](audits/2026-11-06-painel-clean-production.md).
