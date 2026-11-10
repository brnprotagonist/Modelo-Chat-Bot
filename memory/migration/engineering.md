# Candidatos: engineering

Candidatos extraídos dos 43 arquivos `.md` de `docs/engineering/` (operacional, painel, Meu Assistente, CRM, CRM de clientes, histórico de conversa, consumo de IA, coexistência e ambiente controlado), lidos em 10/11/2026.

### Ambientes separados e segredos fora do Git

- kind: constraint
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@baa86df, brnprotagonist/Modelo-Chat-Bot@974106a
- supersedes: none
- tags: ambientes, segredos, operacao

Em 28/08/2026 o projeto fixou três contextos operacionais distintos: local, teste controlado e piloto. Banco, tokens e credenciais do piloto nunca são reutilizados em teste local, e o ambiente controlado precisa ser distinguível do piloto em logs e configuração. Segredos reais ficam apenas no gerenciador do provedor, nunca versionados. O frontend não recebe token da Meta, chave de IA, connection string administrativa ou segredo de autenticação. Rotação de segredo não pode exigir alteração de código.

### Deploy não é go-live

- kind: decision
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@baa86df
- supersedes: none
- tags: deploy, operacao

Em 28/08/2026 ficou decidido que uma publicação técnica e a liberação do piloto são etapas diferentes. A ordem é validar build e checks, aplicar migration compatível, publicar backend, validar health e readiness, publicar painel, validar login, validar a integração em ambiente controlado e fazer o smoke test. O bot não é ativado para clientes só porque o deploy terminou. Core Evals e Client Evals aplicáveis precisam estar verdes antes de a release avançar.

### Rollback começa parando o dano

- kind: procedure
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@baa86df
- supersedes: none
- tags: rollback, operacao

Em 28/08/2026 a ordem mínima de rollback foi definida: usar a pausa global da IA, interromper o envio automático, reverter a aplicação para a última versão estável, validar banco e mensagens pendentes e rodar um smoke reduzido antes de reativar a IA. Migration destrutiva nunca é revertida automaticamente. Versão de Playbook só volta para uma versão previamente aprovada pela política de publicação.

### Backup só conta com restauração testada

- kind: constraint
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@baa86df
- supersedes: none
- tags: backup, operacao

Em 28/08/2026 o projeto passou a exigir pelo menos um teste de restauração antes do go-live, com data, ambiente, responsável e resultado registrados. Um backup sem teste de restauração não conta como controle validado. O drill oficial recebe um banco descartável e vazio, recusa destino que já tenha tabelas e grava um relatório sem URLs nem credenciais.

### Migration versionada e revisada com o ticket

- kind: constraint
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@baa86df
- supersedes: none
- tags: banco, migrations

Em 28/08/2026 toda migration passou a entrar versionada no repositório e a ser revisada junto do ticket que exige a mudança. Mudança destrutiva exige plano explícito de preservação e backup. Isolamento entre empresas e constraints de integridade não podem depender só da interface. Deploy não executa seed de demonstração no ambiente do piloto.

### Ambiente controlado separado do piloto, com worker desligado

- kind: procedure
- true_on: 2026-08-30
- sources: brnprotagonist/Modelo-Chat-Bot@39c4281
- supersedes: none
- tags: whatsapp, operacao, meta

Em 30/08/2026 o primeiro WhatsApp conectado passou a ser um número de teste em tenant próprio (`pulso-controlled-test`), separado do tenant real do cliente. O worker comercial fica desligado durante toda a criação e vinculação das contas e só liga no smoke controlado, depois de webhook, banco, painel, IA, Meta e object storage validados. O check de onboarding recusa worker ligado durante a preparação. O número real do cliente só entra depois do smoke do número de teste.

### WABA de teste exige portfólio empresarial legítimo

- kind: finding
- true_on: 2026-08-31
- sources: brnprotagonist/Modelo-Chat-Bot@924089a
- supersedes: none
- tags: meta, whatsapp

Em 31/08/2026 o primeiro smoke de status recebeu callback `failed` com o código Meta `130497`, que a documentação define como restrição da WABA para enviar a determinados países. A WABA de teste pertencia a um Business Portfolio preexistente e não a um portfólio dedicado da Pulso. A inspeção mostrou a WABA `BLOCKED` por perfil empresarial incompleto e erro de método de pagamento, com o número em si em qualidade `GREEN`. O projeto decidiu não preencher dados empresariais fictícios nem contornar a verificação; o smoke brasileiro só continua com um portfólio dedicado e regularizado.

### Object storage sai do Cloudflare R2 para o Backblaze B2

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@267a9c2, brnprotagonist/Modelo-Chat-Bot@828ef9f
- supersedes: external: Cloudflare R2 como storage privado de mídia bruta
- tags: storage, custo

Em 01/09/2026 o Pulso deixou de depender do Cloudflare R2 para mídia bruta. O Backblaze B2 foi escolhido para o ambiente controlado por oferecer 10 GB gratuitos e declarar no cadastro que não exige cartão; o Supabase Storage também foi avaliado como alternativa compatível com S3. O runtime continua usando o `@aws-sdk/client-s3` e recebe endpoint, região, bucket e credenciais por configuração, sem camada própria de provedores. O bucket é privado, a application key é restrita ao bucket e bytes brutos nunca entram em coluna PostgreSQL. A retenção de mídia bruta continua em 30 dias após o encerramento da oportunidade.

### GPT-5.6 Luna como modelo comercial direto

- kind: decision
- true_on: 2026-09-03
- sources: brnprotagonist/Modelo-Chat-Bot@76cfd12
- supersedes: none
- tags: ia, gateway

Em 03/09/2026 o runtime de vendas foi ligado ao Vercel AI Gateway com `openai/gpt-5.6-luna`, usando uma única chave compartilhada do Gateway. A transcrição usava o endpoint de transcrição do Gateway e passou ao default `google/gemini-3.5-transcribe` porque o WhatsApp entrega voice notes como `audio/ogg` e o modelo da OpenAI rejeitou o formato. Esse é o estado anterior à Eve e foi substituído em 22/09/2026.

### Allowlist de contatos antes de ligar a IA

- kind: decision
- true_on: 2026-09-03
- sources: brnprotagonist/Modelo-Chat-Bot@9d68893
- supersedes: none
- tags: ia, custo, privacidade

Em 03/09/2026 o worker ganhou a variável `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` para limitar o custo do teste controlado. A checagem acontece antes da mídia e antes da decisão comercial, então contato fora da lista não consome IA. A allowlist é preenchida manualmente e nunca deriva dado pessoal de forma automática. Contatos fora dela continuam sem resposta automática.

### Token temporário da Meta não sustenta a operação

- kind: finding
- true_on: 2026-09-03
- sources: brnprotagonist/Modelo-Chat-Bot@db65f25, brnprotagonist/Modelo-Chat-Bot@414a184
- supersedes: none
- tags: meta, whatsapp

Em 03/09/2026 a Graph API passou a responder OAuth `190` com subcódigo `463`, informando que a sessão do token temporário havia expirado. Em 04/09/2026 um envio real falhou com `190`/`467` porque o usuário havia feito logout. Depois do smoke, o token temporário do App Dashboard precisa ser substituído por um token de system user com `business_management`, `whatsapp_business_messaging` e `whatsapp_business_management`. O bloqueio é do token, não do modelo, do Gateway ou do Playbook.

### Adapter de IA divergindo do SDK e do schema

- kind: failure
- true_on: 2026-09-13
- sources: PR #93, PR #94, brnprotagonist/Modelo-Chat-Bot@3b0e9c4, brnprotagonist/Modelo-Chat-Bot@612dfe3
- supersedes: none
- tags: ia, transcricao, validacao

Em 13/09/2026 a transcrição de um voice note real falhou com HTTP 400 e a primeira hipótese culpou a rota, mas o retry mostrou que a rota antiga respondia 404. A causa era que o adapter manual não enviava todos os headers obrigatórios do SDK oficial do Gateway; a regressão em `provider-readiness.test.ts` fixa rota e headers. No mesmo dia a geração foi bloqueada com `AI decision cited a knowledge source outside the Context Pack`, porque o schema estruturado aceitava qualquer string e o worker só aceitava `playbook:<versão>` e fontes aprovadas. A correção passou a gerar o enum do schema exatamente com esses identificadores, mantendo a validação defensiva do worker.

### Painel same-origin atrás de um proxy de borda

- kind: decision
- true_on: 2026-09-15
- sources: brnprotagonist/Modelo-Chat-Bot@fba45c8
- supersedes: none
- tags: painel, autenticacao

Em 15/09/2026 o painel deixou de depender de cookie cross-site no navegador. O painel passou a usar um Worker do provedor de borda para encaminhar `/api/*` ao backend, mantendo autenticação e chamadas do navegador same-origin. O backend continua rejeitando mutação `/api/*` sem o `Origin` exato da origem web. O cookie cross-site usava `SameSite=None` e só podia voltar a `strict` com painel e API no mesmo site.

### Sales Brain passa a rodar na Eve com DeepSeek

- kind: decision
- true_on: 2026-09-22
- sources: PR #154, brnprotagonist/Modelo-Chat-Bot@e5bca5c, PR #187, brnprotagonist/Modelo-Chat-Bot@98db2d9
- supersedes: GPT-5.6 Luna como modelo comercial direto
- tags: ia, eve, custo

Em 22/09/2026 o cérebro comercial passou a rodar na Eve, com instruções próprias em `apps/eve-agent`, em vez do adapter direto da OpenAI. Em 24/09/2026 a Eve ganhou modo econômico: uma sessão efêmera por turno, sem tools por padrão e limite de uma inferência bem-sucedida. O backend manteve a autoridade sobre Context Pack, Playbook, preço, pagamento e handoff. O modelo econômico atual é `deepseek/deepseek-v4.1-flash` pelo Vercel AI Gateway; Luna ficou restrita à configuradora do assistente.

### Runtime de produção migra do Railway para a OCI

- kind: decision
- true_on: 2026-09-25
- sources: PR #197, brnprotagonist/Modelo-Chat-Bot@39b9798
- supersedes: external: backend e webhook publicados no Railway como runtime de produção
- tags: infraestrutura, custo, oci

Em 25/09/2026 o runtime da Pulso passou a rodar numa VM OCI gratuita ARM64 administrada por SSH, e o Railway saiu do caminho operacional. API, Eve e painel passaram a rodar na mesma máquina em serviços systemd. A exposição pública passou a usar um túnel Cloudflare dedicado ao Pulso. Esse é o estado anterior ao painel servido pela própria OCI.

### Painel e API servidos pela própria OCI

- kind: decision
- true_on: 2026-09-29
- sources: PR #240, brnprotagonist/Modelo-Chat-Bot@bdbf67f, PR #237, brnprotagonist/Modelo-Chat-Bot@1453895
- supersedes: Painel same-origin atrás de um proxy de borda
- tags: painel, infraestrutura, oci

Em 29/09/2026 o painel deixou o Cloudflare Pages e passou a ser servido pelo Node da própria OCI, em `pulso-panel.service`, atrás do túnel. A API canônica ficou em `https://pulso-api.dashblock.fun`, com o webhook Meta em `/webhooks/meta/whatsapp`, e o painel em `https://pulsoadm.dashblock.fun`, onde `/api/*` vai para a mesma API. O fluxo passou a ser same-origin sem proxy de terceiro. O smoke real de 29/09/2026 confirmou INBOUND pelo domínio público, processamento do job pela Eve e resposta OUTBOUND com `DELIVERED` da Meta.

### Inventário de ativos Meta da Pulso

- kind: finding
- true_on: 2026-10-15
- sources: brnprotagonist/Modelo-Chat-Bot@24945ef
- supersedes: none
- tags: meta, whatsapp

Em 15/10/2026 a leitura do Gerenciador do WhatsApp mostrou o portfólio Pulso Market, ID `1540995840598640`, com três contas WhatsApp: `1077583034858516` e `1621779802661662` sem telefone cadastrado, e `1099692575949944` com um telefone não verificado. O seletor também continha a Test WhatsApp Business Account `1009524092134990`, que não foi usada como candidata à ativação. Aprovação de conta não comprova registro de telefone nem elegibilidade de coexistência. O número-alvo confirmado pelo proprietário funciona no bot e ainda não está no WhatsApp Business App.

### Rascunho do assistente separado do Playbook publicado

- kind: decision
- true_on: 2026-10-20
- sources: PR #247, brnprotagonist/Modelo-Chat-Bot@c85d145
- supersedes: none
- tags: assistente, arquitetura

Em 20/10/2026 o rascunho do assistente ganhou tabela própria (`assistant_drafts`), separada de `playbook_versions` e `active_playbooks`. O worker comercial não consulta essa tabela, então salvar rascunho não altera atendimento, Meta, catálogo ou Playbook. A flag `ASSISTANT_DRAFT_ENABLED` nasce desligada e a API recusa gravação com ela desligada. Somente OWNER edita; MEMBER ativo consulta. Texto de objetivo é dado não privilegiado e não é inserido no prompt nesta etapa.

### Neon Free suspende por compute, não por storage

- kind: finding
- true_on: 2026-10-20
- sources: PR #251, brnprotagonist/Modelo-Chat-Bot@a50b0eb
- supersedes: none
- tags: banco, neon, custo

Em 20/10/2026 o projeto Neon Free `pulso-controlled` foi suspenso por franquia de compute: 110,09 de 100 CU-h desde 30/09, com apenas 106,84 MB de storage e 1,05 GB de transferência. O plano Free reseta o compute no período mensal seguinte e a suspensão preserva os dados, mas trocar de projeto não move identidade de produção, tenant nem sessões. Uma página pública de readiness passou a receber HTTP 503 `database:error`. A lição durável é que chamadas ociosas ao banco, e não volume de dados, é o que estoura a franquia.

### Worker acordado por sinal explícito e painel a cada 15 minutos

- kind: decision
- true_on: 2026-10-21
- sources: PR #251, brnprotagonist/Modelo-Chat-Bot@8be4a9f, PR #258, brnprotagonist/Modelo-Chat-Bot@ba70d63
- supersedes: none
- tags: workers, painel, custo

Em 20 e 21/10/2026 o projeto trocou poller curto por trabalho dirigido por evento para deixar o compute do Neon suspender. O webhook persiste mensagem e job na mesma transação e só acorda o worker depois do commit; jobs vencidos vêm de timestamps do banco. O painel removeu os quatro pollers de 3 segundos e passou a atualizar a cada 15 minutos, mantendo carregamento ao abrir ou trocar tela, após mutações e no refresh explícito, sem SSE ou push. `/health` não consulta o banco e `/readiness` faz só `SELECT 1`, sem varredura profunda. Limite aceito: produtor que não sinaliza o app pode esperar até 15 minutos.

### Sugestões do time são informação não privilegiada

- kind: decision
- true_on: 2026-10-21
- sources: PR #261, brnprotagonist/Modelo-Chat-Bot@e3fa539
- supersedes: none
- tags: assistente, autorizacao

Em 21/10/2026 qualquer integrante ativo passou a enviar até dez orientações por hora, consultando apenas as próprias. O OWNER vê todas as orientações da empresa e copia uma para o rascunho sem salvar nem publicar automaticamente. Orientações e objetivos não alteram guardrails, não executam ferramentas e não confirmam pagamento. Só o simulador segregado recebe o texto do rascunho; o worker do WhatsApp continua lendo o Playbook publicado.

### Configuradora com Luna isolada e cotas próprias

- kind: decision
- true_on: 2026-10-27
- sources: issue #276, PR #278, brnprotagonist/Modelo-Chat-Bot@2eb7080
- supersedes: none
- tags: assistente, ia, custo

Em 27/10/2026 a configuradora do assistente passou a usar `openai/gpt-6-luna` com chave própria, sem herdar a variável global da Eve. Ela faz uma chamada por mensagem, com `maxRetries=0`, saída limitada, timeout de 30 segundos e cotas persistentes por empresa e dia. As reservas de orçamento são limite operacional de tentativas, não extrato de cobrança: custo não informado pelo provedor fica desconhecido, nunca zero. Áudio aceita WAV, WebM, Ogg/Opus e MP4 até 4 MB e 120 segundos, com duração conferida no servidor; MP3 ficou fora do release. Salvar a conversa não publica nada, e perfil e catálogo continuam com confirmação humana própria.

### Perfil e catálogo publicam juntos a partir de snapshot

- kind: decision
- true_on: 2026-10-28
- sources: issue #266, brnprotagonist/Modelo-Chat-Bot@14757d8, PR #281, brnprotagonist/Modelo-Chat-Bot@22b491f
- supersedes: none
- tags: assistente, catalogo, publicacao

Em 22/10/2026 o catálogo comercial passou a ser publicado como versão imutável e ativado atomicamente, com RLS forçada e flag por empresa. Em 28/10/2026 uma publicação confirmada pelo OWNER passou a ativar perfil e catálogo do mesmo snapshot numa transação única, e o rollback recupera o conjunto. O teste do assistente e o worker do WhatsApp usam o mesmo montador de contexto, preservando as diferenças de canal e as ações externas proibidas no simulador. A Eve recebe o snapshot publicado como fatos comerciais, não como instruções privilegiadas; desconto, parcelamento e unidade não informada continuam bloqueados. O validador de preço aceita vírgula, parêntese e o conectivo "de" no nome do serviço, mantendo palavras e números, e continua rejeitando serviço, preço, duração ou base divergentes.

### CRM com funil padrão, automação opcional e movimento imediato

- kind: decision
- true_on: 2026-11-03
- sources: issue #283, PR #284, brnprotagonist/Modelo-Chat-Bot@c56a6d7, brnprotagonist/Modelo-Chat-Bot@7a1bcda
- supersedes: none
- tags: crm, produto

Em 30/10/2026 o CRM passou a inicializar um único funil padrão, de forma transacional e idempotente, quando a empresa ainda não tem nenhum, preservando etiquetas, campos e correções manuais. Só a automação de etapas é ligada nessa inicialização; as demais categorias de automação continuam desligadas até o proprietário configurar e salvar. Cartões de demonstração ficam isolados em `crm_demo_cards`, sem telefone, contato, conversa, job ou envio, e não entram em métricas. Em 03/11/2026 o arraste passou a mover o cartão imediatamente, com confirmação por cartão: o PUT devolve posição e revisão canônicas e falha restaura e reconcilia a posição sem repetir a gravação. Cadastro e edição de contatos ficam em Clientes, e o aceite do proprietário em 03/11/2026 aprovou o Kanban publicado.

### Clientes reutiliza a ficha canônica do CRM

- kind: decision
- true_on: 2026-11-05
- sources: issue #288, PR #289, brnprotagonist/Modelo-Chat-Bot@db41426
- supersedes: none
- tags: clientes, crm

Em 05/11/2026 Clientes passou a abrir a lista paginada de contatos, incluindo quem ainda não comprou, usando etiquetas, campos e revisão canônica do CRM. A interface anterior continua disponível quando o CRM está desabilitado, preservando o contrato da API de clientes para os consumidores existentes. Edição manual do nome prevalece sobre a próxima mensagem recebida do WhatsApp. Exportação e exclusão autorizada incluem os campos do perfil CRM, e a correção de nome por privacidade preserva a escolha manual. O Kanban continua usando os mesmos contatos.

### Painel claro e carregado por tela

- kind: decision
- true_on: 2026-11-06
- sources: issue #291, PR #292, brnprotagonist/Modelo-Chat-Bot@588ea29, issue #294, PR #295, brnprotagonist/Modelo-Chat-Bot@b8baa34
- supersedes: none
- tags: painel, ux, performance

Em 06/11/2026 o painel passou a usar tema exclusivamente claro, com SVG oficial e movimento CSS discreto que respeita `prefers-reduced-motion`, mantendo alvo de toque mínimo de 44 px. A busca global sem função foi retirada e notificações abrem Hoje. No mesmo dia a navegação passou a buscar só os dados da tela ativa, cancelando requisições de telas abandonadas, e CRM, Assistente e Configurações viraram módulos sob demanda. Oportunidades perdeu a tela autônoma e Configurações foi para a engrenagem ao lado da empresa. A entrada JavaScript caiu cerca de 30%; o painel continua revalidando a sessão ao voltar à aba.

### Teste do assistente usa IA real e marca só a revisão testada

- kind: decision
- true_on: 2026-11-07
- sources: PR #281, brnprotagonist/Modelo-Chat-Bot@98a81b0, issue #303, brnprotagonist/Modelo-Chat-Bot@18ad26c
- supersedes: none
- tags: assistente, teste, ia

Em 28/10/2026 a prévia fictícia foi removida: cada envio explícito faz uma consulta real e abrir, digitar, salvar ou iniciar nova conversa não chama a IA. Em 07/11/2026 a jornada ficou em quatro atalhos (configurar, revisar, testar, publicar), e navegar por eles não inicia inferência, não salva e não publica. O indicador de testado aparece só depois de uma resposta válida à simulação da revisão salva atual; editar campo ou salvar outra revisão invalida a marcação. A indicação é local à sessão e à revisão e não representa aprovação de qualidade nem autoriza publicação. O proprietário continua podendo publicar sem contratar uma chamada adicional de teste.

### Consumo de IA: reserva antes da consulta e teto de consultas

- kind: decision
- true_on: 2026-11-07
- sources: issue #305, brnprotagonist/Modelo-Chat-Bot@8c5589f, brnprotagonist/Modelo-Chat-Bot@ec807d7
- supersedes: none
- tags: ia, custo, tenancy

Em 07/11/2026 o Pulso passou a registrar antes de cada consulta potencialmente paga iniciada pela aplicação e a limitar consultas por empresa e mês UTC. A reserva é atômica; reserva que pode ter chegado ao provedor permanece contabilizada após falha ou reinício, e só tentativa comprovadamente não iniciada devolve capacidade. Teto inteiro configurável pelo OWNER, com zero pausando novas consultas, sem interromper intake nem atendimento manual; a partir de 80% aparece aviso no painel. Tokens e custos só são registrados quando o provedor informa, e valor ausente é desconhecido, nunca zero. Limite de consultas não é teto financeiro nem franquia de cobrança, e custo reportado é informativo. O lock normaliza o UUID da empresa em caixa única depois que maiúsculas e minúsculas geraram duas reservas para uma vaga.

### Clientes carrega histórico só do contato selecionado

- kind: decision
- true_on: 2026-11-07
- sources: issue #301, brnprotagonist/Modelo-Chat-Bot@c1ac878
- supersedes: none
- tags: clientes, performance, privacidade

Em 07/11/2026 entrar em Clientes deixou de carregar o histórico de toda a empresa; selecionar um contato busca só a ficha e as oportunidades dele, inclusive antes da primeira venda. A ficha mostra apenas a próxima ação já persistida na oportunidade aberta, sem geração adicional de IA. Troca de sessão ou empresa remonta a área e limpa o estado, e resposta atrasada não preenche outra seleção. Falha temporária preserva os dados carregados com aviso, enquanto 401/403/404 removem o histórico em cache para não manter dado privado após perda de acesso. A atualização automática continua de 15 minutos e só ocorre com a página visível.

### Arraste por toque falhava após mudança de largura

- kind: failure
- true_on: 2026-11-07
- sources: issue #306, brnprotagonist/Modelo-Chat-Bot@abe3daa
- supersedes: none
- tags: crm, e2e, ux

Em 07/11/2026 o arraste por toque do Kanban recebia todos os eventos e o botão estava habilitado, mas não gravava. Depois da troca de largura desktop para 760 px, o efeito de animação ainda usava posições anteriores, e a mudança de destino durante o gesto disparava a animação entre colunas de origem e destino. O cache de posições passou a ser invalidado no resize e a animação depende só de mudanças no quadro. O mesmo dia corrigiu outro defeito: o carregamento de Pendências terminava antes da consulta complementar, então Hoje passou a aguardar as duas consultas. Ampliar timeout não corrigia a causa.

### Histórico de conversa em páginas com cursor estável

- kind: decision
- true_on: 2026-11-07
- sources: issue #308, brnprotagonist/Modelo-Chat-Bot@cfc4da5, brnprotagonist/Modelo-Chat-Bot@a4564e6, brnprotagonist/Modelo-Chat-Bot@022fc07
- supersedes: none
- tags: conversa, privacidade, performance

Em 07/11/2026 o atendimento passou a consultar páginas de até 100 mensagens anteriores, com cursor versionado por empresa e conversa e sem OFFSET. As datas vêm do PostgreSQL com seis casas de microssegundo porque converter por Date perderia precisão e esconderia mensagens na fronteira. O índice existente cobre o prefixo da consulta, então nenhuma migração foi necessária. O painel guarda só a página histórica visível e os cursores de retorno, revalidando no refresh autorizado para não acumular cópias privadas. Conteúdo expirado continua redigido e sinaliza `contentExpired`, o que desmonta a prévia protegida. Fixture de teste que criava administradores de plataforma colidia no mesmo schema e passou a usar schema próprio.

### Release auditada com papel PostgreSQL restrito

- kind: decision
- true_on: 2026-11-09
- sources: issue #311, brnprotagonist/Modelo-Chat-Bot@334949e
- supersedes: none
- tags: seguranca, banco, deploy

Em 09/11/2026 a produção passou a rodar com a release imutável em `/opt/pulso` e ferramentas próprias, com API e Eve sob `pulso-api` e painel sob `pulso-panel`. O papel `pulso_runtime` é criado por SQL, não pela Console do Neon, e não tem SUPERUSER, BYPASSRLS, CREATEDB, CREATEROLE nem ownership privilegiada. O processo público tem DML apenas nas tabelas de domínio, `schema_migrations` só com SELECT e nenhum acesso a sudo, Docker ou escrita no código. Se a migração falhar antes de comprovar schema e papel seguros, os serviços ficam parados em estado migration-blocked com alerta crítico; não existe fallback automático para o código legado nem para a identidade administrativa.

### Processo público sem chaves administrativas e painel estático

- kind: decision
- true_on: 2026-11-09
- sources: issue #311, brnprotagonist/Modelo-Chat-Bot@0e7c24f, brnprotagonist/Modelo-Chat-Bot@bbc56
- supersedes: none
- tags: seguranca, deploy, painel

Em 09/11/2026 o ambiente do processo público foi limitado às 46 variáveis declaradas no schema da API, e `NEON_API_KEY` e `META_ADMIN_ACCESS_TOKEN` ficaram fora dele. Os originais permanecem só na configuração administrativa protegida e na recuperação cifrada. O painel passou a ser servido estaticamente pelo Node existente, sem Vite preview em produção, aceitando GET e HEAD com fallback SPA controlado. O pnpm 11 tenta instalar dependências antes de rodar scripts, então o wrapper do serviço usa `verify-deps-before-run=false`: instalação e auditoria acontecem na preparação com lockfile congelado.

### Backup externo diário com recuperação comprovada

- kind: decision
- true_on: 2026-11-09
- sources: issue #311, brnprotagonist/Modelo-Chat-Bot@712c249
- supersedes: none
- tags: backup, seguranca

Em 09/11/2026 a rotina diária passou a rodar às 03:15 de America/Sao_Paulo, com retenção inicial de sete dias em prefixo exclusivo do B2 existente. Dump e contagens vêm do mesmo snapshot exportado por conexão não poolada, e o bundle inclui banco, configurações e manifesto. Cifragem GPG com chave de recuperação fora do host e metadados assinados com Ed25519; download exige o fingerprint público fixado fora do servidor. O RPO técnico inicial é de 24 horas e não existe SLA comercial. A credencial atual do bucket não é imutável contra exclusão por quem a controla, e essa proteção ficou como etapa operacional futura.

### Produção após o corte de 09/11/2026

- kind: finding
- true_on: 2026-11-09
- sources: issue #311, brnprotagonist/Modelo-Chat-Bot@bbcad56
- supersedes: none
- tags: release, producao, operacao

Em 09/11/2026 a release auditada foi publicada com a aplicação `bbcad561f8d4824c06ad7742bdc56180cf0528d9`, 35 migrações aplicadas e 41 tabelas conferidas na restauração. API, Eve, painel e acesso real do proprietário foram verificados, com modelos Eve/DeepSeek e configuradora Luna preservados. O backup externo diário e o monitor horário ficaram habilitados, e a cópia foi baixada, descriptografada e restaurada em PostgreSQL 18 frio com contagens e fingerprints iguais. A release anterior permanece para rollback e a coexistência do WhatsApp Business segue em etapa separada, em standby. O corte não incluiu merge compartilhado nem mensagem real de teste.

## Classificação dos arquivos

- docs/engineering/2026-10-20-neon-free-workers.md: histórico — registro de otimização e validação já executadas, com estado de 20/10.
- docs/engineering/2026-10-21-painel-15min-neon-free.md: histórico — plano e estimativa de candidata que já foi publicada.
- docs/engineering/AI-USAGE-GUARD.md: vivo — critérios ainda usados para operar teto e medição de consumo de IA.
- docs/engineering/AI-USAGE-IMPLEMENTATION.md: histórico — registro de implementação e provas da entrega #305.
- docs/engineering/ASSISTANT-JOURNEY.md: histórico — registro da jornada entregue na #303.
- docs/engineering/AUDIT-PRODUCTION-ROLLOUT.md: vivo — contrato e runbook do corte auditado, backup e rollback ainda usados na operação atual.
- docs/engineering/CLIENTES-FICHA.md: histórico — registro de entrega e publicação da #288.
- docs/engineering/CLIENTES-FOCUSED-HISTORY.md: histórico — registro de entrega e validação da #301.
- docs/engineering/CONTROLLED-ENVIRONMENT.md: histórico — log datado do ambiente controlado, com Railway e estados já superados.
- docs/engineering/CONVERSATION-HISTORY-IMPLEMENTATION.md: histórico — registro de implementação e provas da #308.
- docs/engineering/CONVERSATION-HISTORY-PAGES.md: histórico — critérios da candidata antes da implementação.
- docs/engineering/CONVERSATION-HISTORY-REVIEW.md: histórico — parecer de revisão de uma entrega concluída.
- docs/engineering/CRM-KANBAN-INTERACTION.md: histórico — registro da interação publicada em 03/11.
- docs/engineering/CRM-LAYOUT-C.md: histórico — registro da escolha visual de 29/10.
- docs/engineering/CRM-READY-BOARD.md: histórico — registro da candidata e do ensaio de 30/10.
- docs/engineering/CRM-REVISAO.md: histórico — parecer de revisão da implementação do CRM.
- docs/engineering/CRM-ROLLOUT.md: vivo — aplicação e reversão do CRM com flags e rollback ainda válidos.
- docs/engineering/CRM-VALIDACAO.md: histórico — evidências de validação da integração do CRM.
- docs/engineering/META-WHATSAPP-ONBOARDING.md: vivo — checklist de onboarding do número real que ainda não foi executado.
- docs/engineering/MEU-ASSISTENTE-ALINHAMENTO-AUDIO.md: histórico — registro de correção de áudio e publicação de 28/10.
- docs/engineering/MEU-ASSISTENTE-CONTEXTO-COMERCIAL.md: histórico — registro da correção de contexto comercial de 28/10.
- docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276-PR.md: histórico — descrição de PR e evidências da entrega #276.
- docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276-ROLLOUT.md: vivo — procedimento de ativação, teste humano e rollback da configuradora.
- docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276-VALIDATION.md: histórico — registro de validação da configuradora.
- docs/engineering/MEU-ASSISTENTE-DRAFT.md: histórico — contrato da primeira fatia do rascunho, já implementada.
- docs/engineering/MEU-ASSISTENTE-DRAFT-VALIDATION.md: histórico — registro de validação de 20/10.
- docs/engineering/MEU-ASSISTENTE-LIVE-CATALOG.md: histórico — registro da primeira fatia do catálogo publicado.
- docs/engineering/MEU-ASSISTENTE-PUBLICACAO.md: histórico — causa, correção e evidências da publicação de 28/10.
- docs/engineering/MEU-ASSISTENTE-PUBLISH-273.md: histórico — critérios de aceite de uma entrega concluída.
- docs/engineering/MEU-ASSISTENTE-STUDIO.md: histórico — registro do redesenho visual e das medições de 27 e 28/10.
- docs/engineering/MEU-ASSISTENTE-STUDIO-PR.md: histórico — descrição de PR e evidências do studio.
- docs/engineering/MEU-ASSISTENTE-TEAM-GUIDANCE.md: histórico — registro da implementação de orientações do time.
- docs/engineering/MEU-ASSISTENTE-TESTE-IA.md: histórico — registro do teste com IA real de 28/10.
- docs/engineering/OPERATIONS-READINESS.md: vivo — regras operacionais de deploy, rollback, backup, observabilidade e incidente ainda em vigor.
- docs/engineering/PAINEL-CLARO-MOVIMENTO.md: histórico — registro da execução visual de 06/11.
- docs/engineering/PAINEL-CLEAN-LOADING.md: histórico — registro da simplificação e do carregamento por tela.
- docs/engineering/PROVIDER-ACCOUNT-ONBOARDING.md: vivo — ordem de criação e vinculação de contas de Neon, B2, Gateway e Meta ainda serve à operação, apesar das partes de Railway e Pages já superadas.
- docs/engineering/WHATSAPP-COEXISTENCE-PULSO.md: histórico — conferência operacional datada de 15/10.
- docs/engineering/WHATSAPP-COEXISTENCE-STAGE.md: vivo — critérios de entrada e saída da etapa de coexistência, ainda referenciados como standby.
- docs/engineering/WINDOWS-E2E-STABILITY.md: histórico — registro de causa e correção da instabilidade de E2E de 07/11.
- docs/engineering/evidence/ai-usage/validation.md: histórico — evidência sanitizada da validação de consumo de IA.
- docs/engineering/evidence/assistant-journey/review.md: histórico — parecer de revisão da #303.
- docs/engineering/evidence/clientes-focused-history/review.md: histórico — parecer de revisão da #301.
