# Candidatos: superpowers

Fontes lidas: os 18 arquivos `.md` de `docs/superpowers/` (um README, seis specs e onze planos), com a data e a origem de cada decisão conferidas em `git log`.

### Fundação sobre Supabase local e VPS

- kind: decision
- true_on: 2026-08-22
- sources: PR #3
- supersedes: none
- tags: infra, banco, deploy

Em 22/08/2026 a fundação do MVP foi planejada com PostgreSQL no Supabase local e hospedagem em VPS. O plano criava monorepo TypeScript, contratos compartilhados, API Fastify e isolamento multiempresa provado por testes. Em 26/08/2026 esse desenho foi substituído pela infraestrutura oficial.

### Cloudflare R2 só quando mídia ou backup justificarem

- kind: decision
- true_on: 2026-08-22
- sources: PR #2, PR #40
- supersedes: none
- tags: infra, midia

Em 22/08/2026 o storage ficou adiado: R2 entraria apenas quando a necessidade de mídia ou backup justificasse a ativação. O MVP não pré-seleciona armazenamento de objetos antes disso. A decisão foi mantida na consolidação de infraestrutura de 26/08/2026.

### OpenAI como provedor inicial, começando por gpt-5.6-luna

- kind: decision
- true_on: 2026-08-22
- sources: PR #2
- supersedes: none
- tags: ia, modelo

Em 22/08/2026 o provedor inicial de IA do MVP era OpenAI, começando pelo modelo `gpt-5.6-luna`. O documento pedia concentrar a chamada o suficiente para trocar de provedor depois sem espalhar SDK pelo domínio. Não haveria roteamento multi-modelo antes de existir uma segunda implementação real.

### IA conversa; o backend controla e valida a decisão

- kind: decision
- true_on: 2026-08-22
- sources: PR #2, PR #25
- supersedes: none
- tags: ia, seguranca, arquitetura

Em 22/08/2026 a regra central ficou: a IA conversa e o backend controla. A IA produz uma decisão estruturada (`SalesTurnDecision`), com resposta, intenção, sinais, temperatura, ação sugerida e handoff. O backend valida schema, tenant, estado da conversa, permissão e limites antes de persistir ou executar. Saída inválida falha fechada: nenhuma ação crítica roda sozinha, e o caso vira retry limitado ou handoff.

### Isolamento multiempresa explícito e provado por RLS

- kind: constraint
- true_on: 2026-08-22
- sources: PR #3
- supersedes: none
- tags: tenancy, banco, seguranca

Em 22/08/2026 toda tabela de negócio passou a pertencer explicitamente a um `business_id` ou a uma relação inequívoca com o tenant. Nenhuma query de domínio depende só de IDs globais recebidos do cliente, e o tenant nunca é escolhido pelo navegador. Políticas de RLS no PostgreSQL são a camada extra, com teste provando que a empresa A não enxerga a empresa B. O piloto tem uma empresa, mas o código não pode assumir `business_id` fixo.

### Fato declarado e inferência da IA ficam distinguíveis na memória

- kind: constraint
- true_on: 2026-08-22
- sources: PR #2, PR #18
- supersedes: none
- tags: memoria, ia, privacidade

Em 22/08/2026 a memória separou informação declarada ou confirmada de inferência da IA. Uma inferência não pode virar fato silenciosamente. A memória é minimizada, isolada por tenant e retomada só quando ainda válida, sem reaproveitar preço, escopo ou autorização antigos.

### Nenhuma abstração de infraestrutura antes da necessidade real

- kind: preference
- true_on: 2026-08-22
- sources: PR #2
- supersedes: none
- tags: arquitetura, simplicidade

Em 22/08/2026 ficou proibido pré-selecionar Redis, banco vetorial, ORM ou framework só para deixar preparado. Processamento assíncrono entra quando a especificação provar necessidade, não como requisito de arquitetura. Sem uma segunda implementação real, também não se constrói roteamento multi-modelo nem abstração complexa de provedores.

### Precedência de conhecimento: Playbook, dado vivo, fato confirmado, documento aprovado

- kind: decision
- true_on: 2026-08-22
- sources: PR #25
- supersedes: none
- tags: conhecimento, ia

Em 22/08/2026 a ordem de precedência ficou: regras do Playbook limitam o comportamento, dado operacional ao vivo vence documento antigo em estado mutável, fato confirmado pelo contratante vence informação pública não validada e documento aprovado vence o conhecimento geral do modelo. Conhecimento geral pode explicar conceito, mas nunca preencher lacuna de preço, política, prazo, garantia, estoque, agenda ou escopo da empresa. Item mutável precisa de validade e versionamento explícitos. Informação antiga não continua válida só porque ainda está indexada.

### Lacuna ou conflito de conhecimento não se resolve por palpite

- kind: procedure
- true_on: 2026-08-22
- sources: PR #25
- supersedes: none
- tags: conhecimento, ia, atendimento

Em 22/08/2026 ficou definido que a IA não inventa o fato ausente. Ela pergunta ao cliente só quando ele pode fornecer o dado; se o dado depende da empresa, pede humano ou ADM. Todo `KNOWLEDGE_GAP` vira candidato de melhoria do Playbook. Em `KNOWLEDGE_CONFLICT`, a precedência só vale quando é inequívoca; caso contrário, a validação é humana.

### Infraestrutura oficial passou a Railway, Neon e Cloudflare

- kind: decision
- true_on: 2026-08-26
- sources: PR #40
- supersedes: Fundação sobre Supabase local e VPS
- tags: infra, banco, deploy

Em 26/08/2026 a infraestrutura oficial do MVP passou a ser Railway para backend e webhook, PostgreSQL gerenciado pelo Neon e Cloudflare Pages para o painel. DNS e TLS também ficaram na Cloudflare. A identidade administrativa seguiu no Neon Managed Better Auth. A troca substituiu o desenho de Supabase local com VPS e foi adotada na consolidação da arquitetura.

### Mobile é canal primário do painel, com 320 px sem scroll horizontal

- kind: preference
- true_on: 2026-08-31
- sources: PR #81
- supersedes: none
- tags: painel, mobile, ux

Em 31/08/2026 o mobile virou critério de aceitação de cada fatia do painel, não um aplicativo separado. Toda tela precisa funcionar em 320, 360, 390 e 430 px sem scroll horizontal global. Alvos de toque principais têm área confortável e botões críticos não dependem de hover. A mesma função existe em desktop e mobile; nenhuma ação sensível desaparece no celular.

### Painel evolui sobre a SPA existente, sem design system

- kind: preference
- true_on: 2026-08-31
- sources: PR #81
- supersedes: none
- tags: painel, simplicidade

Em 31/08/2026 a finalização do painel foi definida como incremental sobre a SPA React com Vite existente, sem reescrita. Reutilizar componentes e endpoints primeiro; criar biblioteca de UI, tokens novos ou abstração de layout para o futuro fica proibido. `app.tsx` e `styles.css` só se dividem quando a parte tocada fica mais fácil de entender ou testar. Melhoria visual nunca move autorização para o frontend.

### Polling basta no piloto; sem WebSocket nem SSE

- kind: decision
- true_on: 2026-08-31
- sources: PR #81
- supersedes: none
- tags: painel, arquitetura

Em 31/08/2026 o polling existente foi mantido como suficiente para o piloto, e WebSocket ou SSE ficaram fora. O painel não ganha endpoint novo só por conveniência visual: a menor leitura necessária basta, com autorização no backend. O tenant nunca vem do navegador como autoridade.

### Board de oportunidades é visualização, não atalho para burlar regra comercial

- kind: constraint
- true_on: 2026-08-31
- sources: PR #81
- supersedes: none
- tags: painel, crm

Em 31/08/2026 o board de Oportunidades foi definido sobre os estados existentes, mostrando só o necessário para decidir o próximo passo. Drag-and-drop só entra quando a mudança de estágio for uma ação de domínio aprovada. `WON` e `LOST` continuam estados reais, e marcar `LOST` exige ação humana com motivo. O board é uma visualização, não uma forma de contornar regra comercial.

### Painel provado com dados controlados antes de ativar provedor pago

- kind: procedure
- true_on: 2026-08-31
- sources: PR #81
- supersedes: none
- tags: painel, testes, release

Em 31/08/2026 a prioridade antes do smoke pago foi fechar o painel com dados controlados e E2E determinístico. OpenAI, Meta real e R2 continuaram desativados nessa etapa. A conclusão exigia o fluxo operacional completo em Playwright com PostgreSQL real de teste. Implementar e testar não autorizava go-live, conexão do número nem ativação do worker comercial.

### PLATFORM_ADMIN é autoridade global separada de membership

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@d4f12b0
- supersedes: none
- tags: acesso, plataforma, seguranca

Em 01/09/2026 a Pulso ganhou a autoridade global `PLATFORM_ADMIN`, fora de `memberships`, com exatamente um administrador ativo no MVP. O mesmo frontend serve o painel da Pulso e o painel do contratante; a sessão informa o escopo do ator. O banco mantém a lista de platform admins ligada ao `auth_subject`, e o primeiro é criado por bootstrap interno auditável. Nenhuma tela, endpoint público ou permissão de tenant cria outro platform admin. A role do plugin de Auth do Neon não vale como autorização de produto.

### Modo suporte não é impersonação do OWNER

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@d4f12b0, brnprotagonist/Modelo-Chat-Bot@6c03d7c
- supersedes: none
- tags: acesso, plataforma, auditoria

Em 01/09/2026 o modo suporte ficou definido como acesso privilegiado explícito, com o platform admin ainda autenticado como platform admin. O tenant escolhido vai num cabeçalho de suporte dedicado, aceito só depois de o backend provar `PLATFORM_ADMIN`; OWNER e MEMBER têm o cabeçalho rejeitado. O RLS continua limitando a consulta ao único tenant selecionado. Uma faixa fixa identifica o modo, entrada e saída são auditadas e a identidade real do administrador nunca é trocada pela do OWNER.

### Convite por e-mail é a única entrada de OWNER e MEMBER

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@d4f12b0
- supersedes: none
- tags: acesso, convite

Em 01/09/2026 o convite virou a única forma de onboarding de OWNER e MEMBER. O token tem entropia criptográfica, uso único, validade de 7 dias e é guardado só como hash SHA-256. Reenviar gera token novo e invalida o anterior; revogar impede a aceitação. Um e-mail tem no máximo um convite pendente por tenant, e a aceitação exige sessão autenticada com o mesmo e-mail do convite. Não existe cadastro público de empresa.

### Resend transporta convites; senha só no Neon Managed Better Auth

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@d4f12b0, brnprotagonist/Modelo-Chat-Bot@6c03d7c
- supersedes: none
- tags: acesso, convite, email

Em 01/09/2026 o Resend foi escolhido como transporte dos convites, atrás de um único adapter, com adapter determinístico nos testes. A chave fica só no backend e o remetente é configuração de ambiente. O plano usa `fetch` nativo, sem adicionar o SDK do Resend nem fila dedicada de e-mail. Falha de envio não ativa membership. A senha é tratada só pelo Neon Managed Better Auth e nunca passa por endpoint de domínio da Pulso.

### Uma identidade, uma membership; um tenant, um OWNER no MVP

- kind: constraint
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@d4f12b0
- supersedes: none
- tags: acesso, tenancy

Em 01/09/2026 o MVP limitou cada identidade a uma membership ativa de tenant, com falha explícita quando o e-mail já está ligado a outra empresa. Cada tenant tem no máximo um OWNER, e transferir ou substituir OWNER ficou fora do escopo. `GERENCIAR_EQUIPE` administra MEMBER, mas não remove, rebaixa ou substitui o OWNER. Não existe seletor de tenant para OWNER ou MEMBER.

### Suspender tenant preserva dados e bloqueia operação e outbound

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@d4f12b0
- supersedes: none
- tags: tenancy, operacao, seguranca

Em 01/09/2026 o tenant ganhou estado operacional `ACTIVE` ou `SUSPENDED`, e suspender não apaga identidade, membership, conversa, oportunidade, mídia nem auditoria. O painel mostra conta suspensa e as APIs operacionais negam ações. O worker comercial e novos envios outbound não operam, e o webhook responde de forma compatível sem gerar resposta comercial automática. O platform admin ainda abre o tenant suspenso em suporte e pode reativá-lo, com auditoria nos dois casos.

### Abertura guiada do Pulso Demo é configuração versionada do Playbook

- kind: decision
- true_on: 2026-09-13
- sources: brnprotagonist/Modelo-Chat-Bot@d585cf0, brnprotagonist/Modelo-Chat-Bot@3b03847
- supersedes: none
- tags: whatsapp, playbook, atendimento

Em 13/09/2026 a abertura guiada ficou como `entry_flow` JSON opcional e imutável na versão do Playbook, ativa só em tenant que o possui. No primeiro contato elegível o worker não chama o modelo: envia até três mensagens determinísticas, a última com um a três reply buttons. O clique vira `entry_route` explícita, validada contra o Playbook ativo, e não concede capacidade nova. Texto livre continua atendível sem clique. O smoke ficou restrito ao tenant `pulso-controlled-test`.

### Abertura do Pulso Demo apontava para pulso-ewb.pages.dev

- kind: finding
- true_on: 2026-09-13
- sources: brnprotagonist/Modelo-Chat-Bot@d585cf0
- supersedes: none
- tags: endpoint, demo

Em 13/09/2026 a terceira mensagem da abertura do Pulso Demo incluía o link `https://pulso-ewb.pages.dev/`. O link fazia parte da copy aprovada do Playbook `0.4-demo`. Os três botões eram `HIRE`, `HOW_IT_WORKS` e `QUESTIONS`, nessa ordem.

### Simulador do Meu Assistente usa Context Pack sintético e não tem efeito comercial

- kind: decision
- true_on: 2026-10-20
- sources: PR #247
- supersedes: none
- tags: painel, ia, testes

Em 20/10/2026 o simulador foi definido para o OWNER testar o rascunho salvo com o motor e o provedor atuais, sem conversa real, WhatsApp ou mudança de estado comercial. O serviço monta Context Pack sintético com conhecimento aprovado e perfil de rascunho não privilegiado, e usa o mesmo validador, sem adapter de envio ou persistência comercial. As flags são independentes e desligadas por padrão, e o limite é 20 mensagens, 1000 caracteres por mensagem e 30 tentativas por hora por empresa. Conteúdo de conversa não entra em log nem auditoria, só identidade, revisão e resultado. Objetivo livre não altera guardrails, capacidades ou fontes aprovadas.

### Painel clean com cinco entradas e Atendimento em abas

- kind: preference
- true_on: 2026-11-06
- sources: brnprotagonist/Modelo-Chat-Bot@d70e28d
- supersedes: none
- tags: painel, ux

Em 06/11/2026 o painel passou a ter cinco entradas, com Atendimento em abas Conversas e Pendências, ficha recolhível e resumo em expansão. A paleta clara violeta da prévia entrou em `panel-appearance.css`. A mudança foi só de apresentação, sem migração, contrato ou modelo novo. Takeover, envio, pagamento e orçamento foram preservados, e nenhuma navegação dispara requisição desnecessária.

### Teto mensal de consultas de IA reservado antes da chamada

- kind: decision
- true_on: 2026-11-07
- sources: issue #305
- supersedes: none
- tags: ia, custo, banco

Em 07/11/2026 cada empresa ganhou um teto mensal em consultas de IA, anulável, contado no mês UTC e com zero significando pausa. A reserva é persistida antes da chamada externa: se o processo morre, a reserva continua contada, e início depois de expiração não faz chamada não contabilizada. O limite não é teto financeiro nem número de requisições internas do provedor. Estouro no worker encerra a geração e cria pendência `CRITICAL_BLOCK` com motivo `AI_USAGE_LIMIT`, sem resposta de WhatsApp. As rotas respondem 429 com código distinguível.

### Uso de IA ausente é desconhecido, nunca zero

- kind: preference
- true_on: 2026-11-07
- sources: issue #305
- supersedes: none
- tags: ia, custo, dados

Em 07/11/2026 ficou definido que só medições reportadas pelo provedor entram no relatório de consumo. Valor parcial ou ausente é tratado como desconhecido, jamais como zero ou como custo completo. Falha ou timeout conta tentativa com uso desconhecido. O ledger não guarda conteúdo de conversa, áudio, mídia ou metadado bruto.

### Histórico de conversa em páginas com cursor estável

- kind: decision
- true_on: 2026-11-07
- sources: issue #308
- supersedes: none
- tags: painel, historico, privacidade

Em 07/11/2026 o operador passou a percorrer todo o histórico em páginas limitadas, sem carregar tudo de uma vez. A rota `GET /api/conversations/:conversationId/messages?before=cursor` devolve página de até 100 mensagens e cursor versionado, vinculado a tenant e conversa, sem offset nem tamanho escolhido pelo cliente. Conteúdo expirado não aparece. Erros 401, 403, 404 e 423 limpam os dados privados da tela, e o refresh da página não faz retry automático.

### Runtime público roda com papel restrito e RLS forçada

- kind: constraint
- true_on: 2026-11-07
- sources: PR #300
- supersedes: none
- tags: seguranca, banco, ops

Em 07/11/2026 o runtime passou a ser validado com um papel de banco restrito, sem privilégios administrativos e sem `BYPASSRLS`. O release check de menor privilégio passou a ser observável, e regressões isoladas provam que worker e suporte mantêm o comportamento autorizado com esse papel. Migração e runtime usam credenciais separadas. Credenciais administrativas e acesso a sudo, Docker e escrita no código ficam fora do processo público.

### PostgreSQL descartável de testes precisa de 1 GiB

- kind: failure
- true_on: 2026-11-07
- sources: PR #300
- supersedes: none
- tags: testes, banco

Em 07/11/2026 a suíte completa falhou num PostgreSQL descartável limitado a 512 MiB porque o background writer foi morto no meio da execução. Repetida com 1 GiB, passou sem alterar recursos de produção. A conclusão durável é dimensionar o banco descartável de testes em 1 GiB antes de culpar a suíte.

### Funcionalidade que funciona não sai só por comparação de mercado

- kind: preference
- true_on: 2026-11-07
- sources: PR #300
- supersedes: none
- tags: produto, decisao

Em 07/11/2026 o fechamento da auditoria definiu que nenhuma funcionalidade em operação seria removida apenas porque a comparação com concorrentes a classificou como de baixo retorno. Candidatos a remoção, fusão ou corte entram com critério de aceite e custo. A decisão de produto volta para o dono do produto com links e evidência, não para o executor.

### Não repetir a suíte completa sem mudança ou falha que justifique

- kind: procedure
- true_on: 2026-11-09
- sources: issue #311
- supersedes: none
- tags: testes, ops

Em 09/11/2026 o rollout auditado registrou que a suíte completa não deve ser repetida sem uma mudança ou falha que justifique a repetição. Tipos, lint, formato, testes, evals e E2E rodam no corte e no CI, não em loop por garantia. Rulings e resultados ficam no registro de execução e na evidência pública sanitizada.

### Backup externo diário cifrado, com restauração provada

- kind: procedure
- true_on: 2026-11-09
- sources: issue #311
- supersedes: none
- tags: ops, backup, banco

Em 09/11/2026 o rollout auditado fechou um backup diário com snapshot PostgreSQL e manifesto consistentes, upload S3 cifrado com GPG e confirmação HEAD/GET. A retenção é exata de 7 dias, no prefixo do backup, e a última cópia é preservada. Um monitor confere a saúde a cada 26 horas, a chave privada fica fora do host e o processo privilegiado é separado. A restauração isolada com a chave offhost foi provada e o RTO registrado.

### API e painel rodam em processos separados, sem privilégio

- kind: decision
- true_on: 2026-11-09
- sources: issue #311
- supersedes: none
- tags: ops, seguranca, deploy

Em 09/11/2026 API e painel passaram a rodar em serviços e usuários de sistema separados, `pulso-api` e `pulso-panel`, com artefatos e toolchain `root`-owned em `/opt/pulso`. O painel é servido por um servidor estático pequeno, só GET/HEAD, com fallback de SPA e negação de travessia e symlink. A prova do ambiente controlado negou sudo, Docker, leitura de credenciais administrativas e escrita no código. O modelo e o worker foram preservados.

### Release ativa bbcad561 em 09/11/2026

- kind: finding
- true_on: 2026-11-09
- sources: issue #311
- supersedes: none
- tags: release, ops

Em 09/11/2026 a aplicação publicada em produção era `bbcad561`, concluindo o rollout auditado da issue #311. A coexistência do WhatsApp permaneceu em STANDBY. Não houve merge compartilhado nesse corte.

### Restauração a frio exige espera TCP explícita no harness

- kind: failure
- true_on: 2026-11-09
- sources: issue #311
- supersedes: none
- tags: backup, testes, ops

Em 09/11/2026 o incidente de inicialização da restauração foi resolvido no harness. O harness passou a esperar a porta TCP do PostgreSQL antes de restaurar, em vez de assumir que o banco já aceita conexão. A espera definitiva foi comprovada em inicialização fria do PostgreSQL 18.
