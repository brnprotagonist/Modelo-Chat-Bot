# Candidatos: root

Candidatos extraídos de `docs/CURRENT-STATE.md`, `docs/PRODUCT-DECISIONS.md`, `docs/PRODUCT-DEFINITION-GATE.md`, `docs/REQUISITOS.md`, `docs/PILOT.md`, `docs/GO-LIVE-CHECKLIST.md`, `docs/SAAS-BOOTSTRAP.md`, `docs/WORKFLOW.md` e `README.md`, lidos em 10/11/2026.

### Pulso é um vendedor virtual com motor único e Playbook por empresa

- kind: decision
- true_on: 2026-08-22
- sources: PR #7, PR #19, brnprotagonist/Modelo-Chat-Bot@cf0c9d0
- supersedes: none
- tags: produto, motor, playbook

Em 22/08/2026 a função principal ficou decidida: a Pulso substitui a maior parte do primeiro atendimento comercial humano e mantém handoff quando a decisão exige autoridade humana. Não existe código nem bot independente por cliente; um esqueleto único é especializado por Playbook, conhecimento e configuração. Característica específica de uma empresa fica no Playbook e só vira capacidade do Motor quando for reutilizável de forma justificável.

### Canal único é a WhatsApp Cloud API oficial da Meta

- kind: decision
- true_on: 2026-08-22
- sources: PR #7
- supersedes: none
- tags: canal, whatsapp

Em 22/08/2026 o canal do MVP ficou fixado na WhatsApp Business Platform / Cloud API oficial da Meta. Integrações baseadas em WhatsApp Web ficaram fora da arquitetura principal. A coexistência com o WhatsApp Business App não é dependência do MVP.

### Vendedor Consultivo Adaptativo e qualificação sem score

- kind: decision
- true_on: 2026-08-22
- sources: PR #15, PR #17, PR #19
- supersedes: none
- tags: motor, qualificacao

Em 22/08/2026 o Motor adotou o Vendedor Consultivo Adaptativo com AICRA, Next Best Action adaptativa, fechamento progressivo e uma única tentativa de recuperação após recusa. A qualificação do MVP é FRIO, MORNO ou QUENTE com sinais, motivo e próxima ação, sem score de 0 a 100. A temperatura é dinâmica e a próxima ação não pode pular os dados mínimos de orçamento exigidos pelo Playbook.

### Memória comercial separa contato, oportunidade, fato e inferência

- kind: decision
- true_on: 2026-08-22
- sources: PR #18, brnprotagonist/Modelo-Chat-Bot@06713c5
- supersedes: none
- tags: memoria, dominio

Em 22/08/2026 a memória comercial ficou decidida com fatos separados de inferências e Contato separado de Oportunidade. O resumo comercial da oportunidade é vivo e o histórico de orçamento não vira preço atual automaticamente. A memória é isolada por empresa e retém apenas o que a política de privacidade permite.

### Orçamento com aprovação humana e retorno imediato à IA

- kind: decision
- true_on: 2026-08-22
- sources: PR #10
- supersedes: none
- tags: orcamento, aprovacao

Em 22/08/2026 o orçamento humano virou capacidade padrão do Motor para serviços sem preço determinístico. O caminho preferencial é o ADM informar valor e condições e devolver a venda à IA imediatamente, reduzindo trabalho manual. Cada Playbook define quais serviços usam preço fixo ou aprovação humana e quais dados são exigidos antes de orçar.

### Multimodal Sales Core no mesmo pipeline comercial

- kind: decision
- true_on: 2026-08-22
- sources: PR #25
- supersedes: none
- tags: multimodal, conhecimento

Em 22/08/2026 texto, áudio, imagem e documento passaram a entrar no mesmo pipeline, com interpretação estruturada, conhecimento autorizado e decisão estruturada antes de qualquer ação. Web search livre ficou desativada para fatos da empresa, documento do cliente é entrada não confiável e lacuna ou conflito de conhecimento não se resolve por palpite. Resposta em áudio por padrão, clonagem de voz, geração de imagens e vídeo como fluxo principal ficaram fora do primeiro MVP.

### Pix é o caminho padrão de cobrança e comprovante não confirma pagamento

- kind: decision
- true_on: 2026-08-22
- sources: PR #29
- supersedes: none
- tags: pix, pagamento

Em 22/08/2026 o primeiro MVP adotou Pix como cobrança padrão quando o Playbook autoriza, com envio de valor e chave aprovados e pedido de comprovante. O comprovante abre uma Solicitação de Verificação de Pagamento e nunca confirma pagamento sozinho. Cartão, boleto e meios não automatizados vão para handoff de pagamento, e a IA não coleta dados de cartão no WhatsApp.

### Pagamento confirmado encerra a venda e silencia a IA

- kind: decision
- true_on: 2026-08-22
- sources: PR #31
- supersedes: none
- tags: pagamento, handoff

Em 22/08/2026 ficou decidido que pagamento confirmado por fonte autorizada torna a oportunidade WON, o contato vira Cliente e a conversa entra em HUMAN_ACTIVE. Nessa oportunidade a IA permanece silenciosa, sem retorno automático, e o humano conduz retirada, entrega, fotos e dúvidas de pós-venda. Uma necessidade futura do mesmo contato pode criar nova oportunidade e voltar ao fluxo comercial do bot.

### Retenção por classe de dado no primeiro MVP

- kind: decision
- true_on: 2026-08-22
- sources: PR #35
- supersedes: none
- tags: privacidade, retencao

Em 22/08/2026 a estratégia Lean Privacy fixou retenção de mídia bruta por 30 dias, mensagens e transcrições por 90 dias, memória estruturada por 12 meses desde a última atividade, logs por 30 dias e auditoria comercial por 12 meses. Dados sensíveis ficam fora da memória por padrão e pedidos de privacidade passam por decisão autorizada. O isolamento por tenant vale também na localização e exclusão de dados.

### QUOTE_TO_WON_RATE é a métrica principal, sem meta inventada

- kind: decision
- true_on: 2026-08-22
- sources: PR #35
- supersedes: none
- tags: metricas, piloto

Em 22/08/2026 a métrica principal do piloto ficou definida como QUOTE_TO_WON_RATE, acompanhada de scorecard de qualidade, falhas e custo. Falhas críticas têm alvo zero e nunca são diluídas em média. O projeto não inventa meta percentual antes do baseline real, e as primeiras 50 a 100 conversas relevantes recebem revisão manual intensiva.

### Evolução do Sales Brain é dirigida por evals

- kind: decision
- true_on: 2026-08-22
- sources: brnprotagonist/Modelo-Chat-Bot@06713c5
- supersedes: none
- tags: evals, qualidade

Em 22/08/2026 a estratégia oficial virou Sales Brain Eval-Driven, com Core Evals para o Motor e Client Evals derivados do Playbook de cada empresa. Conversas reais, takeovers e motivos de ganho ou perda alimentam sugestões, mas nenhuma alteração entra automaticamente em produção. Fine-tuning ficou fora do MVP até haver volume real, falha recorrente e eval que prove ganho.

### Trabalho é decidir primeiro, especificar depois, programar por último

- kind: preference
- true_on: 2026-08-22
- sources: PR #6
- supersedes: none
- tags: workflow, processo

Em 22/08/2026 o Brian passou a definir as funções com o Claude, que coordena a entrega no GitHub, e essa decisão substituiu orientações anteriores. Trabalho rotineiro vai direto para a menor mudança verificável, sem planejamento ou agentes obrigatórios. Deploy, migration real, mensagem de teste e merge compartilhado continuam exigindo autorização humana explícita.

### Ponytail full filtra overengineering sem simplificar segurança

- kind: constraint
- true_on: 2026-08-22
- sources: PR #6
- supersedes: none
- tags: processo, escopo

Em 22/08/2026 o ponytail ficou ativo em nível full durante design e implementação. Ele não pode simplificar segurança, privacidade, integridade de dados, validação em fronteiras nem comportamento explicitamente aprovado. O MVP começa como monólito modular, com um provedor de IA, PostgreSQL e um canal, e função que existe só para "talvez no futuro" sai do escopo.

### GitHub Issues é o tracker e ADR fica para decisão cara

- kind: decision
- true_on: 2026-08-22
- sources: PR #6
- supersedes: none
- tags: workflow, issues

Em 22/08/2026 o GitHub Issues de brnprotagonist/Modelo-Chat-Bot virou o tracker oficial, com os labels needs-triage, needs-info, ready-for-agent, ready-for-human e wontfix. O contexto de domínio começa em single-context e CONTEXT.md é apenas glossário. ADR fica reservado a decisões realmente caras de reverter.

### Tickets verticais e TDD red-green

- kind: procedure
- true_on: 2026-08-22
- sources: PR #6
- supersedes: none
- tags: tdd, tickets

Em 22/08/2026 a implementação passou a andar em tickets verticais que entregam comportamento observável de ponta a ponta. Cada ticket declara blockers, cabe em uma sessão e não mistura funcionalidades independentes. O código segue red então green por comportamento, testa comportamento em vez de internals e não antecipa funcionalidade que o teste atual não exige.

### Revisão, commit e PR seguem regras fixas

- kind: procedure
- true_on: 2026-08-22
- sources: PR #6
- supersedes: none
- tags: revisao, git

Em 22/08/2026 a revisão passou a comparar a implementação com a main em dois eixos independentes: padrões e estrutura, e aderência à spec ou ticket. Antes do PR, código especulativo é removido, com a pergunta sobre o que dá para deletar sem perder requisito. Os commits seguem Conventional Commits, uma mudança lógica por commit, sem commit direto na main para funcionalidade e com PR ligado ao ticket. Checks e testes ficam verdes antes do merge, e nenhuma credencial ou segredo é versionado.

### Supabase seria o banco gerenciado do MVP

- kind: decision
- true_on: 2026-08-22
- sources: brnprotagonist/Modelo-Chat-Bot@2f5326b, brnprotagonist/Modelo-Chat-Bot@56b36d8, brnprotagonist/Modelo-Chat-Bot@aeea4f3
- supersedes: none
- tags: banco, infra

Em 22/08/2026 a arquitetura oficial escolheu PostgreSQL gerenciado pelo Supabase como banco inicial e uma fundação experimental sobre Supabase e VPS. O desenho previa serviço de autenticação integrado ao banco e camada própria de orquestração da IA. Em 26/08/2026 essa base foi trocada pela arquitetura do PR #40, a fundação antiga ficou pausada e não deve ser retomada literalmente.

### Cloudflare R2 seria o storage de mídia

- kind: decision
- true_on: 2026-08-24
- sources: brnprotagonist/Modelo-Chat-Bot@40da735
- supersedes: none
- tags: storage, midia

Em 24/08/2026 o Cloudflare R2 foi a escolha inicial para mídia, mas a ativação exigia método de pagamento. O deploy ficou adiado para não criar cobrança antes de uma necessidade real. Em 01/09/2026 essa escolha foi substituída por outro provedor.

### Arquitetura oficial do SaaS: Railway, Neon e Cloudflare

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@fc895e6
- supersedes: Supabase seria o banco gerenciado do MVP
- tags: infra, arquitetura

Em 26/08/2026 a PR #40 fixou Railway para backend e webhook, Neon PostgreSQL multi-tenant, Neon Managed Better Auth, Cloudflare Pages e DNS/TLS, e object storage S3 privado. A plataforma ficou compartilhada entre clientes, sem banco, painel ou serviço por empresa. A hospedagem do backend foi substituída depois pela OCI gratuita.

### Painel segue a referência visual aprovada em 26/08

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@fc895e6, brnprotagonist/Modelo-Chat-Bot@4159668
- supersedes: none
- tags: painel, produto

Em 26/08/2026 o Painel ADM ficou decidido com fidelidade máxima à referência visual aprovada, com sidebar, tela Hoje, lista de conversas, chat, contexto comercial, orçamento, pagamento e funil na mesma composição. Equipe fica dentro de Configurações para preservar a navegação aprovada. Mobile e desktop têm paridade funcional e a interface nunca substitui a autorização do backend.

### Painel oferece temas Claro, Escuro e Automático

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@39f805d
- supersedes: none
- tags: painel, tema

Em 26/08/2026 o painel passou a oferecer tema Claro, Escuro e Automático do sistema, sem mudança de estrutura, permissões ou ações disponíveis. A decisão valeu até 06/11/2026, quando o painel passou a ser exclusivamente claro. A tela Métricas manteve o mesmo conteúdo em mobile e desktop.

### Piloto começa com um único usuário administrativo

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@c5daad5
- supersedes: none
- tags: acesso, piloto

Em 26/08/2026 o piloto ficou definido com somente o proprietário como usuário administrativo inicial, único autorizado a receber e decidir orçamentos até adicionar integrantes. As permissões granulares aprovadas são ASSUMIR_CHAT, APROVAR_PAGAMENTOS, VISUALIZAR_ORCAMENTOS, APROVAR_REJEITAR_ORCAMENTOS e GERENCIAR_EQUIPE, com efeito imediato. GERENCIAR_EQUIPE pode ser delegada sem transferir a propriedade da conta.

### IA sugere LOST e o humano decide

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@ee384f2
- supersedes: none
- tags: lost, comercial

Em 26/08/2026 ficou decidido que a IA nunca marca uma oportunidade como LOST sozinha; ela sugere encerramento e motivo. O painel exige motivo entre preço, timing, concorrente, confiança, sem condição financeira, sem fit, sem resposta ou outro com nota curta. "Vou pensar", silêncio curto, pedido de desconto, pagamento não localizado e orçamento vencido não bastam para encerrar.

### Notificação forte só para pendência acionável

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@ee384f2, brnprotagonist/Modelo-Chat-Bot@1295fb5
- supersedes: none
- tags: notificacao, operacao

Em 26/08/2026 toda pendência que bloqueia o avanço do cliente passou a gerar notificação imediata para o proprietário e para quem tem a permissão da ação. A cadência é imediato, 3 minutos, 10 minutos e depois a cada 30 minutos, e só para quando alguém assume ou resolve. Mensagem recebida não vira alerta, e ler a notificação não encerra a pendência.

### Reativação outbound fica fora do MVP

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@1295fb5
- supersedes: none
- tags: comercial, escopo

Em 26/08/2026 o primeiro MVP ficou sem contato ativo com leads antigos, sem follow-up automático, campanha, seleção de audiência, prévia de disparo ou módulo de reativação no painel. Recontatar lead durante essa fase acontece fora do produto. A memória permitida continua e retoma o contexto quando o próprio cliente volta a conversar.

### Orçamento da Robinson vale 7 dias corridos

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@2ef1975
- supersedes: none
- tags: orcamento, robinson

Em 26/08/2026 a validade de estimativas e valores finais da Robinson & Robinson ficou em 7 dias corridos. Dentro do prazo o bot usa o orçamento somente sem mudança de escopo. Vencido o prazo ou alterado o escopo, o valor vira histórico e exige revalidação humana antes de voltar a ser apresentado como vigente.

### Cancelamento após sinal exige análise humana

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@a4d3d6e
- supersedes: none
- tags: robinson, cancelamento

Em 26/08/2026 qualquer pedido de cancelamento depois do pagamento do sinal ficou dependente de análise humana. O bot não decide nem promete devolução, retenção parcial ou percentual. A decisão autorizada considera o estágio real do serviço, a compra de materiais e as demais circunstâncias do pedido.

### Nenhum desconto pré-autorizado para a IA

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@ad948e2
- supersedes: none
- tags: robinson, desconto

Em 26/08/2026 o primeiro piloto ficou sem percentual, faixa ou teto de desconto pré-autorizado para a IA. Todo desconto é decidido caso a caso pelo proprietário ou por quem tem APROVAR_REJEITAR_ORCAMENTOS. A IA trabalha a objeção e o valor percebido, mas só apresenta redução depois de aprovação humana explícita.

### Parcelamento e juros só com condição humana

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@bcb561d
- supersedes: none
- tags: robinson, parcelamento

Em 26/08/2026 a IA deixou de definir número de parcelas, calcular juros ou prometer parcelamento sem juros. Um humano informa a condição de cada orçamento e a IA repassa apenas o que foi aprovado, sem transformar condição anterior em regra. O padrão continua 50% de sinal e 50% na entrega, salvo aprovação diferente no caso concreto.

### Garantia de 90 dias sem admissão automática de culpa

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@4d5ab98
- supersedes: none
- tags: robinson, garantia

Em 26/08/2026 a IA passou a informar garantia de serviço de 90 dias sem confirmar cobertura nem prometer reparo. Em uma reclamação, ela coleta identificação, descrição e fotos ou vídeo quando úteis. O responsável humano decide causa e cobertura, e casos fora do prazo ou de garantia de material também exigem análise humana.

### Bot atende 24/7 e o humano de segunda a sábado

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@fdd5492
- supersedes: none
- tags: atendimento, horario

Em 26/08/2026 a disponibilidade humana padrão para aprovação, pagamento, garantia e takeover ficou de segunda a sábado, das 08:00 às 18:00. Aos domingos o humano responde conforme disponibilidade, sem promessa de resposta imediata. O bot atende 24/7 e, fora da janela humana, coleta contexto e encaminha as pendências necessárias.

### Assistente se identifica como assistente virtual

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@ed02907
- supersedes: none
- tags: identidade, transparencia

Em 26/08/2026 o bot ficou com identidade transparente de assistente virtual da Robinson & Robinson. Ele não usa nome humano e nunca finge ser o proprietário ou outro integrante da empresa. Depois da apresentação inicial, conversa naturalmente sem repetir a identidade a cada mensagem.

### CNPJ fica adiado e a IA não informa

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@2b4650c
- supersedes: none
- tags: robinson, cadastro

Em 26/08/2026 o CNPJ da Robinson & Robinson ficou adiado para cadastro posterior e deixou de ser bloqueio funcional do Playbook. Ninguém preenche o número por inferência ou pesquisa pública. Até confirmação direta, a IA não informa CNPJ ao cliente.

### Catálogo de referência curado só de páginas oficiais

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@d531624
- supersedes: none
- tags: catalogo, robinson

Em 26/08/2026 o catálogo de referência da Robinson & Robinson ficou restrito a uma curadoria das páginas oficiais citadas pelo proprietário. O MVP usa nomes, características verificadas e links oficiais. Não espelha imagem externa nem trata preço ou estoque de fornecedor como informação comercial da tapeçaria.

### Baseline do piloto começa vazio

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@0ef2efe
- supersedes: none
- tags: metricas, piloto

Em 26/08/2026 as métricas históricas da Robinson & Robinson ficaram deliberadamente em branco. Não há backfill, estimativa nem reconstrução de conversão, volume ou ticket anteriores. A coleta começa na ativação do bot e o primeiro período observado forma o baseline real do piloto.

### Robinson & Robinson é a primeira empresa do piloto

- kind: decision
- true_on: 2026-08-26
- sources: brnprotagonist/Modelo-Chat-Bot@c5daad5
- supersedes: none
- tags: piloto, robinson

Em 26/08/2026 a Robinson & Robinson Tapeçaria ficou definida como o primeiro Playbook real e a primeira empresa do piloto. A arquitetura continua preparada para vários tenants, sem business_id fixo. Todo preço final da Robinson é orçamento humano, e o bot não calcula nem inventa valor.

### Nenhum código antes do Product Definition Gate

- kind: constraint
- true_on: 2026-08-27
- sources: brnprotagonist/Modelo-Chat-Bot@7ba9b85
- supersedes: none
- tags: gate, processo

Em 27/08/2026 o projeto fixou que spec oficial, tickets de implementação e código de produção só começam com o Product Definition Gate aprovado. O gate exigia usuário, empresa piloto, atendimento humanizado, comportamento comercial, qualificação, handoff, memória, conhecimento, painel mínimo, métricas e funções fora do MVP definidos. Alteração posterior do proprietário entra como nova versão do Playbook e não reabre o gate, salvo decisão estrutural do MVP.

### Gate aprovado com Playbook v0.4 validado

- kind: finding
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@0feb8d4
- supersedes: none
- tags: gate, playbook

Em 28/08/2026 o Product Definition Gate foi aprovado depois da validação formal do Playbook v0.4 pelo proprietário da Robinson & Robinson. O registro marcou o fim da fase de definição e liberou spec, tickets verticais e implementação. As funções fora do MVP já estavam explicitadas nesse mesmo estado.

### Playbook publicado é imutável e rollback é interno

- kind: decision
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@0feb8d4, brnprotagonist/Modelo-Chat-Bot@06713c5
- supersedes: none
- tags: playbook, publicacao

Em 28/08/2026 a publicação do Playbook no piloto ficou controlada pela equipe da Pulso: o proprietário solicita a alteração, não edita nem publica. Versões publicadas são imutáveis e correção gera nova versão. Rollback volta para uma versão previamente aprovada, é operação interna e não tem botão self-service no tenant; publicar não é concedido por GERENCIAR_EQUIPE.

### Plataforma compartilhada, sem infraestrutura por cliente

- kind: constraint
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@2489ff6, brnprotagonist/Modelo-Chat-Bot@974106a
- supersedes: none
- tags: infra, multi-tenant

Em 28/08/2026 ficou fixado que a plataforma é compartilhada entre clientes, sem Railway, banco ou painel independente por empresa. O isolamento é lógico por tenant no schema e nas políticas, e a arquitetura fica preparada para vários tenants sem business_id fixo. Alta disponibilidade complexa fica fora do MVP enquanto não houver necessidade comprovada.

### Painel é a fonte de verdade das decisões sensíveis

- kind: decision
- true_on: 2026-08-28
- sources: brnprotagonist/Modelo-Chat-Bot@0feb8d4
- supersedes: none
- tags: painel, autorizacao

Em 28/08/2026 o painel ficou definido como fonte de verdade das decisões administrativas sensíveis. Notificação externa apenas alerta e direciona para a pendência no painel. A interface não substitui a autorização do backend.

### Conta Meta usa entidade comercial real, sem inventar dados

- kind: constraint
- true_on: 2026-08-31
- sources: brnprotagonist/Modelo-Chat-Bot@8d0ae1a
- supersedes: none
- tags: meta, verificacao

Em 31/08/2026 ficou fixado que a WABA real usa uma entidade comercial legítima e que ninguém inventa dados empresariais para passar verificação. Verificação, método de pagamento e saúde da conta são resolvidos quando a ativação real começa. Ativo de teste bloqueado pela Meta não é usado para contornar política.

### Smoke controlado não autoriza o piloto real

- kind: constraint
- true_on: 2026-08-31
- sources: brnprotagonist/Modelo-Chat-Bot@53273d4
- supersedes: none
- tags: go-live, piloto

Em 31/08/2026 ficou registrado que o smoke controlado não autoriza o piloto automaticamente. Conectar o número real da Robinson & Robinson exige gate próprio: nenhuma falha crítica aberta, Core e Client Evals verdes, smoke completo aprovado, aviso de privacidade validado, proprietário treinado, secrets e recuperação registrados fora do GitHub e autorização explícita. O worker volta a ficar desligado depois da janela de smoke controlado.

### Object storage privado S3 com Backblaze B2

- kind: decision
- true_on: 2026-09-01
- sources: brnprotagonist/Modelo-Chat-Bot@267a9c2
- supersedes: Cloudflare R2 seria o storage de mídia
- tags: storage, midia

Em 01/09/2026 o Cloudflare R2 foi substituído por object storage privado compatível com S3, com Backblaze B2 como padrão do ambiente controlado. O B2 permite cadastro sem cartão e mantém compatibilidade com o SDK AWS já usado pelo backend. Mídia bruta continua fora do PostgreSQL e o bucket segue privado.

### Convite de acesso é manual e guarda só o hash do token

- kind: procedure
- true_on: 2026-09-02
- sources: brnprotagonist/Modelo-Chat-Bot@ca9e4cd
- supersedes: none
- tags: acesso, seguranca

Em 02/09/2026 o convite de OWNER e MEMBER passou a ser gerado no painel e enviado manualmente pelo canal escolhido. O token bruto aparece somente na criação ou renovação, e o banco guarda apenas o SHA-256. Recarregar a página remove o link da interface, e renovar o convite invalida o token anterior. Resend ficou adiado e não bloqueia o go-live.

### Allowlist de teste é temporária e sai do runtime normal

- kind: constraint
- true_on: 2026-09-03
- sources: brnprotagonist/Modelo-Chat-Bot@76cfd12
- supersedes: none
- tags: whatsapp, ambiente

Em 03/09/2026 ficou definido que a allowlist de WhatsApp do ambiente controlado é proteção temporária dos testes. Ela deve estar ausente no runtime normal de produção para não bloquear clientes reais. No teste controlado ela continua obrigatória até o go-live.

### Nada de provedor pago só para avançar desenvolvimento

- kind: constraint
- true_on: 2026-09-16
- sources: brnprotagonist/Modelo-Chat-Bot@fa9ba9b
- supersedes: none
- tags: custo, operacao

Em 16/09/2026 ficou decidido não contratar, recarregar ou ativar cobrança de provedor apenas para avançar o desenvolvimento. Primeiro se esgota o que pode ser validado com código, banco controlado e adapters determinísticos. O último gate reúne somente o que exige conta faturada, credencial real ou ação compartilhada de produção.

### Fora do MVP: billing SaaS, onboarding self-service e mais

- kind: constraint
- true_on: 2026-09-16
- sources: brnprotagonist/Modelo-Chat-Bot@fa9ba9b
- supersedes: none
- tags: escopo, mvp

Em 16/09/2026 a lista de fora do MVP ficou fechada com billing SaaS da Pulso, onboarding self-service, reativação outbound, campanhas, app mobile, segundo provedor de IA, fine-tuning, multiagentes complexos, integração bancária automática e CRM genérico. Esses itens não entram na condição de pronto do primeiro piloto. Complexidade nova só entra quando uma necessidade real ultrapassa o teto da solução simples.

### Regra para mudar prompt: remover conflito antes de empilhar exceção

- kind: procedure
- true_on: 2026-09-22
- sources: brnprotagonist/Modelo-Chat-Bot@06713c5
- supersedes: none
- tags: prompt, qualidade

Em 22/09/2026 o projeto fixou quatro perguntas antes de acrescentar regra ao prompt: se é comportamento global ou fato do tenant, se já existe regra equivalente, se o problema é contexto velho ou conflitante e se há eval real que falha hoje. A orientação é remover conflito, encurtar contexto e testar comportamento observável. Corrigir resposta ruim empilhando exceções ficou explicitamente desaconselhado.

### Troca de modelo exige evals e não muda contratos

- kind: decision
- true_on: 2026-09-22
- sources: brnprotagonist/Modelo-Chat-Bot@06713c5
- supersedes: none
- tags: ia, evals

Em 22/09/2026 ficou decidido que trocar o modelo ou o runtime do Sales Brain exige comparação no mesmo conjunto de evals. A troca não pode alterar Meta, banco, painel, Playbooks ou guardrails. Não existe roteamento autônomo entre modelos no MVP, e o runtime anterior fica apenas como rollback operacional.

### Eve econômico com DeepSeek substitui o Luna

- kind: decision
- true_on: 2026-09-22
- sources: brnprotagonist/Modelo-Chat-Bot@7ea67d0, brnprotagonist/Modelo-Chat-Bot@98db2d9
- supersedes: external: GPT-5.6 Luna como modelo comercial direto da OpenAI
- tags: ia, eve

Em 22/09/2026 o Sales Brain passou a rodar na Eve com DeepSeek, acessado pelo Vercel AI Gateway. A Eve roda em modo econômico, com uma sessão efêmera por turno e uma única inferência comercial por turno normal. O backend da Pulso mantém autoridade sobre Context Pack, Playbook, preço, pagamento e handoff, e o runtime anterior fica apenas como rollback operacional. A Eve roda sem tools por padrão, e tool ou chamada extra só entra com eval e autorização.

### Modelo operacional do Sales Brain é deepseek-v4.1-flash

- kind: finding
- true_on: 2026-09-22
- sources: brnprotagonist/Modelo-Chat-Bot@7ea67d0, brnprotagonist/Modelo-Chat-Bot@712c249
- supersedes: none
- tags: ia, modelo

Em 22/09/2026 o modelo operacional do Sales Brain passou a ser deepseek/deepseek-v4.1-flash, servido pelo Vercel AI Gateway. Em 09/11/2026 o corte auditado preservou os modelos Eve/DeepSeek e a configuradora Luna usada na configuração do assistente. A Eve roda em versão 0.64.0, modo econômico, sessão efêmera por turno e sem tools por padrão.

### Atendimento deve parecer conversa boa de WhatsApp

- kind: preference
- true_on: 2026-09-23
- sources: brnprotagonist/Modelo-Chat-Bot@3161e7e, brnprotagonist/Modelo-Chat-Bot@06fcf70
- supersedes: none
- tags: tom, atendimento

Em 23/09/2026 o Brian fixou que a Pulso deve parecer um bom atendimento comercial de WhatsApp, não formulário, FAQ ou central automática. O tom é próximo, simpático, curto e natural, com uma pergunta principal por vez e reação ao que a pessoa disse antes de coletar dados. A conversa usa emoji leve quando combina, evita travessão e não repete a identidade de assistente a cada mensagem. Transparência e limites comerciais continuam valendo: o tom não dá autoridade para inventar preço, desconto, prazo, garantia ou confirmação de pagamento.

### Backend e webhook passam à OCI gratuita com Cloudflare Tunnel

- kind: decision
- true_on: 2026-09-25
- sources: PR #197, brnprotagonist/Modelo-Chat-Bot@39b9798
- supersedes: Arquitetura oficial do SaaS: Railway, Neon e Cloudflare
- tags: infra, oci

Em 25/09/2026 o runtime de produção saiu do Railway para a OCI gratuita ARM64, com serviço supervisionado e HTTPS por Cloudflare Tunnel. O fim do trial do Railway e o cutover autorizado da issue #197 motivaram a troca. Neon, Cloudflare e o object storage continuaram, e alta disponibilidade complexa permaneceu fora do MVP.

### Proprietário administra até cinco chaves Pix com uma padrão

- kind: decision
- true_on: 2026-09-26
- sources: PR #212
- supersedes: none
- tags: pix, pagamento

Em 26/09/2026 as configurações de pagamento passaram a ser self-service: o OWNER cadastra até cinco chaves Pix e escolhe uma padrão. Somente a chave padrão ativa entra no Context Pack da Eve, então trocar o destino financeiro não exige republicar o Playbook. MEMBER, mesmo com APROVAR_PAGAMENTOS, não troca o destino financeiro, e o suporte de plataforma só administra o tenant selecionado. Sem chave padrão ativa, o fluxo que exige Pix vai para humano em vez de inventar dados.

### Callbacks de entrega da Meta viram estado e falha abre pendência

- kind: finding
- true_on: 2026-09-26
- sources: PR #207
- supersedes: none
- tags: whatsapp, pagamento

Em 26/09/2026 os callbacks de entrega da Meta passaram a persistir SENT, DELIVERED, READ e FAILED. A falha 131047 abre a pendência WHATSAPP_WINDOW_CLOSED, porque a janela de atendimento fechou. Orçamento cuja entrega falha deixa de contar como apresentado e fica UNCERTAIN, sem presented_at nem validade, até ação humana.

### Guardrail rejeitado usa fallback determinístico, sem segunda inferência

- kind: decision
- true_on: 2026-09-26
- sources: PR #215, PR #218, PR #221
- supersedes: none
- tags: ia, guardrail

Em 26/09/2026 o hotfix #215 fixou que uma decisão da Eve rejeitada por guardrail comercial não gera segunda inferência. O backend responde com fallback determinístico seguro, como Pix aprovado quando explicitamente pedido ou handoff curto, e mantém o limite de uma chamada de IA por turno. O hotfix #218 passou a reconhecer pedidos naturais de Pix, normalizando acentos e olhando até os três últimos inbound. O hotfix #221 fez o fallback de Pix responder em uma bolha natural, com chave e favorecido aprovados e pedido curto de comprovante.

### Endpoints públicos ficam em dashblock.fun

- kind: finding
- true_on: 2026-09-29
- sources: brnprotagonist/Modelo-Chat-Bot@bdbf67f, brnprotagonist/Modelo-Chat-Bot@1453895
- supersedes: none
- tags: endpoints, operacao

Em 29/09/2026 a API canônica passou a responder em pulso-api.dashblock.fun e o painel em pulsoadm.dashblock.fun. O Tunnel dedicado da OCI encaminha a API para 127.0.0.1:3000 e o painel para 127.0.0.1:4173. Sem sessão, /api/me responde 401, o que confirma o fluxo same-origin do painel.

### Ambiente controlado testa a experiência da Robinson

- kind: finding
- true_on: 2026-09-29
- sources: brnprotagonist/Modelo-Chat-Bot@1453895, brnprotagonist/Modelo-Chat-Bot@b8f7667, PR #312
- supersedes: none
- tags: ambiente, whatsapp

Em 29/09/2026 o ambiente controlado usava o tenant pulso-controlled-test, worker ativo e Playbook 0.4-robinson-test-20260922, com allowlist obrigatória para os testes. A WABA Pulso estava APPROVED, o app pulso (1619050602921458) inscrito e o número Cloud API com qualidade GREEN. O callback era https://pulso-api.dashblock.fun/webhooks/meta/whatsapp, e em 09/11/2026 esse estado continuava, sem o número real da Robinson no piloto.

### Painel e worker acordam a cada 15 minutos no Neon Free

- kind: decision
- true_on: 2026-10-21
- sources: PR #257
- supersedes: none
- tags: painel, custo

Em 21/10/2026 os quatro pollers de três segundos do painel foram substituídos por atualização automática a cada 15 minutos para reduzir chamadas ociosas no Neon Free. O carregamento ao abrir ou trocar telas, o refresh explícito e a atualização após mutação continuaram. Webhooks acordam o processamento sem esperar o intervalo, e não existe SSE, push nem polling curto por atividade. A economia em CU-h não foi medida e a gratuidade não é garantida.

### Meu Assistente validado pelo proprietário

- kind: finding
- true_on: 2026-10-28
- sources: brnprotagonist/Modelo-Chat-Bot@a715375
- supersedes: none
- tags: assistente, validacao

Em 28/10/2026 o proprietário testou a release 20261028-assistant-publication-280, declarou a função do Meu Assistente validada e autorizou avançar. Essa validação substituiu a pendência de aceite funcional do Meu Assistente. Ela não comprovou coexistência nem ativou o número real da Robinson.

### Kanban simplificado é aceito pelo proprietário

- kind: finding
- true_on: 2026-11-03
- sources: brnprotagonist/Modelo-Chat-Bot@546b935, brnprotagonist/Modelo-Chat-Bot@4512898
- supersedes: none
- tags: crm, validacao

Em 03/11/2026 o proprietário aprovou o Kanban publicado na release 20261103-crm-kanban-interaction-283 e pediu avançar para as próximas funcionalidades. O aceite vale para o Kanban, não para as demais frentes do SaaS. Meu Assistente continuou validado e a coexistência seguiu em standby.

### Produção roda uma única empresa, Pulso - Homolog

- kind: finding
- true_on: 2026-11-05
- sources: brnprotagonist/Modelo-Chat-Bot@39e41e7
- supersedes: none
- tags: producao, tenant

Em 05/11/2026 a base de produção tinha uma única empresa, Pulso - Homolog, com as 33 migrações aplicadas. API, banco, painel e Eve estavam saudáveis, e a sessão real de proprietário foi conferida. Perfis, catálogos e modelos foram preservados, e a coexistência continuou em standby.

### Painel passa a ser exclusivamente claro

- kind: decision
- true_on: 2026-11-06
- sources: PR #292, brnprotagonist/Modelo-Chat-Bot@7ca492c
- supersedes: Painel oferece temas Claro, Escuro e Automático
- tags: painel, tema

Em 06/11/2026 o painel passou a usar somente tema claro, inclusive em Clientes, com SVG oficial e movimento discreto respeitando prefers-reduced-motion. O seletor de tema e a busca global sem função foram retirados. A troca afetou apenas o frontend, sem reinício da API, migration ou mudança de runtime e modelos.

### Oportunidades sai da navegação e Configurações vai para a engrenagem

- kind: decision
- true_on: 2026-11-06
- sources: PR #295, brnprotagonist/Modelo-Chat-Bot@ca46452
- supersedes: Painel segue a referência visual aprovada em 26/08
- tags: painel, navegacao

Em 06/11/2026 o painel perdeu a tela autônoma de Oportunidades e passou a abrir Configurações pela engrenagem ao lado da empresa. Faixas redundantes saíram, e erros e suporte real foram preservados. A navegação busca somente dados relevantes, cancela requests de telas abandonadas e carrega CRM, Assistente e Configurações sob demanda.

### Ordem das frentes: Clientes, assistente e consumo de IA

- kind: decision
- true_on: 2026-11-07
- sources: brnprotagonist/Modelo-Chat-Bot@c1ac878
- supersedes: none
- tags: produto, prioridade

Em 07/11/2026 o proprietário autorizou continuar as frentes de evolução e fixou a ordem: concluir a ficha de Clientes, consolidar a jornada de configurar, revisar, testar e ativar o assistente, e implementar controles de consumo de IA. As entregas devem preservar os fluxos comerciais, o isolamento entre tenants e a validação integrada. A coexistência do WhatsApp Business ficou numa etapa própria, em standby.

### Release ativa é 20261109-audit-ops-311

- kind: finding
- true_on: 2026-11-09
- sources: PR #312, brnprotagonist/Modelo-Chat-Bot@712c249
- supersedes: none
- tags: release, producao

Em 09/11/2026 a aplicação publicada e auditada passou a ser a release /opt/pulso/releases/20261109-audit-ops-311, no commit bbcad561f8d4824c06ad7742bdc56180cf0528d9. O conjunto auditado cobria Clientes, jornada do assistente, consumo de IA, interação do CRM e histórico paginado. O processo público roda com papel restrito, sem credenciais administrativas, e a coexistência continuou fora desse corte.
