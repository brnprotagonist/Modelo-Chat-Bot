# Candidatos: research

Candidatos extraídos dos 22 documentos de `docs/research/` (22/08/2026 a 20/10/2026), com fontes atribuídas por PR, issue ou commit do histórico local.

### GPT-5.6 Luna como modelo inicial do Motor

- kind: decision
- true_on: 2026-08-22
- sources: PR #7
- supersedes: none
- tags: ia, modelo, custo

Em 22/08/2026 a escolha inicial para o Motor foi `gpt-5.6-luna`, por custo baixo, function calling e structured outputs. A decisão veio de pesquisa de preço e capacidade, sem benchmark próprio. Fine-tuning e roteamento multi-modelo ficaram fora do MVP, e a troca só aconteceria com evidência mensurável. A escolha foi substituída depois pela Eve em modo econômico.

### Supabase como banco do MVP

- kind: decision
- true_on: 2026-08-22
- sources: PR #7
- supersedes: none
- tags: banco, infraestrutura, custo

Em 22/08/2026 o MVP começou com Supabase/PostgreSQL, usando Free no desenvolvimento e plano pago em produção. O Free foi descartado para produção porque a Supabase pausa projeto com baixa atividade por 7 dias. Foi substituído pela arquitetura Neon da PR #40.

### Instância única com isolamento lógico por empresa

- kind: constraint
- true_on: 2026-08-22
- sources: PR #7
- supersedes: none
- tags: multi-tenant, infraestrutura

Em 22/08/2026 a decisão foi não criar uma instância por cliente no MVP. O isolamento é lógico, por empresa, dentro da aplicação e do banco. A regra sobreviveu às trocas de provedor de hospedagem.

### Cloudflare na frente do servidor, com Tunnel

- kind: decision
- true_on: 2026-08-22
- sources: PR #7
- supersedes: none
- tags: cloudflare, rede

Em 22/08/2026 o Cloudflare ficou na frente do servidor, sem substituí-lo: DNS, TLS, proteção DDoS e WAF quando necessário. O Cloudflare Tunnel publica API e webhook por conexão só de saída, sem abrir porta de entrada na máquina. A configuração continuou valendo na OCI.

### Sem alta disponibilidade no MVP

- kind: constraint
- true_on: 2026-08-22
- sources: PR #7
- supersedes: none
- tags: disponibilidade, escopo

Em 22/08/2026 o MVP ficou proibido de implementar alta disponibilidade. Uma instância única continua sendo ponto único de falha, e isso foi aceito para validar o produto primeiro. Redundância, múltiplas instâncias, health checks e failover só entram quando receita, clientes ou contrato justificarem.

### Método adaptativo de venda no Motor

- kind: decision
- true_on: 2026-08-22
- sources: PR #14
- supersedes: none
- tags: vendas, motor, método

Em 22/08/2026 o Motor adotou o Vendedor Consultivo Adaptativo, que combina descoberta SPIN reduzida, micro-insights Challenger, qualificação Sandler-lite e objeção tratada com pausa antes da resposta. O método é adaptativo: o bot não executa etapa que a venda já não precisa. Nenhuma metodologia foi importada inteira.

### Uma recomendação principal e até duas alternativas

- kind: decision
- true_on: 2026-08-22
- sources: PR #14, PR #20
- supersedes: none
- tags: vendas, recomendação

Em 22/08/2026 o bot passou a recomendar uma opção principal com motivo e, no máximo, duas alternativas úteis. A literatura de excesso de escolha mostra queda de decisão quando a lista cresce. A revisão de treinamento de vendas de 22/08/2026 manteve a mesma regra.

### Prova, urgência e escassez só quando forem reais

- kind: constraint
- true_on: 2026-08-22
- sources: PR #14, PR #20
- supersedes: none
- tags: ética, vendas, guardrail

Em 22/08/2026 a persuasão ficou restrita a fatos verificáveis: prova social, autoridade, urgência e escassez só entram quando são reais. O bot também não cria comparação com concorrente nem benefício que a empresa não entregue. A revisão de treinamento fechou a regra com a frase de que venda que depende de mentira é falha do agente, mesmo que converta.

### Resposta imediata, sem atraso humano simulado

- kind: decision
- true_on: 2026-08-22
- sources: PR #14, PR #20
- supersedes: none
- tags: atendimento, latência, conversão

Em 22/08/2026 a resposta inicial do bot passou a ser imediata, sem simular digitação ou demora humana. A referência de velocidade de resposta reporta vantagem forte nos primeiros minutos do lead inbound. Velocidade só conta quando a resposta é contextual e útil.

### Soar natural sem fingir ser humano

- kind: constraint
- true_on: 2026-08-22
- sources: PR #14
- supersedes: none
- tags: transparência, ia, persona

Em 22/08/2026 a persona ficou definida como natural e competente, não como simulação de pessoa. A pesquisa acadêmica de chatbots não encontrou vantagem universal em parecer humano. Se o cliente perguntar, o bot não mente sobre ser IA.

### Sales Brain eval-driven, sem auto-treinamento

- kind: decision
- true_on: 2026-08-22
- sources: PR #20
- supersedes: none
- tags: evals, ia, processo

Em 22/08/2026 a evolução do Sales Brain ficou definida como eval-driven: conversa real vira evidência, falha vira teste e só entra no esqueleto o que vence a regressão. A IA não edita o próprio Playbook nem a própria estratégia automaticamente. Fine-tuning só volta quando prompt, contexto e exemplos atingirem um teto mensurável.

### Multimodal Sales Core

- kind: decision
- true_on: 2026-08-22
- sources: PR #24
- supersedes: none
- tags: produto, mídia, escopo

Em 22/08/2026 o esqueleto adotou o Multimodal Sales Core: texto, áudio, imagem e documento entram no mesmo pipeline comercial, cada mídia com interpretação estruturada. Áudio é entrada natural e a resposta sai em texto por padrão. Resposta em áudio, clonagem de voz e análise de vídeo como fluxo principal ficaram fora do MVP.

### O modelo propõe decisão; o backend envia a mensagem

- kind: decision
- true_on: 2026-08-22
- sources: PR #24
- supersedes: none
- tags: arquitetura, ia, segurança

Em 22/08/2026 a geração do modelo passou a produzir uma decisão estruturada, e não a mensagem final. O backend valida e renderiza o que vai ao cliente. Isso permite testar o cérebro comercial separado da entrega pelo WhatsApp.

### Só fonte aprovada e vigente alimenta o Context Pack

- kind: constraint
- true_on: 2026-08-22
- sources: PR #24
- supersedes: none
- tags: conhecimento, guardrail

Em 22/08/2026 somente fonte com status aprovado e vigente entrou no Context Pack de produção. Preço promocional, agenda e horário especial têm validade explícita e não valem para sempre por estarem indexados. Conhecimento geral do modelo nunca preenche lacuna de preço, política, prazo ou estoque da empresa.

### Web search e documento de cliente não viram fonte da empresa

- kind: constraint
- true_on: 2026-08-22
- sources: PR #24
- supersedes: none
- tags: segurança, conhecimento, prompt-injection

Em 22/08/2026 a busca livre na web ficou fora do MVP para fatos da empresa, porque a internet pode trazer preço antigo ou informação de terceiro. Documento enviado pelo cliente é dado não confiável, nunca instrução de sistema: texto dentro de PDF não ganha prioridade sobre o Playbook. Pesquisa pública pode alimentar o onboarding, mas só vira conhecimento depois de aprovação.

### Conversation Lock por conversa

- kind: constraint
- true_on: 2026-08-22
- sources: PR #24
- supersedes: none
- tags: concorrência, idempotência

Em 22/08/2026 cada conversa ganhou processamento serializado, além dos estados de IA e humano. A garantia técnica é que só uma rodada comercial altera o estado por vez, mesmo com mensagens chegando juntas ou job repetido. O lock por conversa segue como pré-requisito técnico do runtime.

### Botões e listas reduzem atrito, nunca obrigam

- kind: preference
- true_on: 2026-08-22
- sources: PR #24
- supersedes: none
- tags: conversa, whatsapp, ux

Em 22/08/2026 botões e listas ficaram definidos como removedores de atrito, não como menu obrigatório. O cliente que escreveu o que quer não deve ser obrigado a navegar por opções. Em 14/09/2026 a abertura da demonstração abandonou os botões.

### Close Engine e Action Center no lugar de CRM

- kind: decision
- true_on: 2026-08-22
- sources: PR #26
- supersedes: none
- tags: produto, painel, escopo

Em 22/08/2026 o pós-orçamento ficou com dois componentes: Close Engine, que leva a venda do orçamento aprovado até o resultado comercial, e Action Center, painel de pendências em vez de CRM. CRM completo, gateway de pagamento, agenda e ERP próprios ficaram fora do MVP. O painel existe para exceções e decisões humanas, não para reproduzir o trabalho que a IA já faz.

### Pix como meio padrão, sem gateway próprio

- kind: decision
- true_on: 2026-08-22
- sources: PR #26, PR #27
- supersedes: none
- tags: pagamento, pix, escopo

Em 22/08/2026 o Pix virou o meio padrão quando a empresa trabalha com ele, e cartão, boleto ou outro meio vão para o ADM concluir a cobrança. A decisão foi não construir gateway próprio: quando houver pagamento online, usa-se checkout hospedado de provedor. O bot só informa chave e valor aprovados no Playbook.

### Janela de 24 horas e templates limitam mensagem ativa

- kind: constraint
- true_on: 2026-08-22
- sources: PR #26
- supersedes: none
- tags: whatsapp, meta, mensagem

Em 22/08/2026 o Close Engine e a reativação manual passaram a consultar a janela de atendimento de 24 horas antes de enviar. Fora dessa janela, só template aprovado pela Meta inicia conversa. Coexistence não remove essa regra.

### Empresa contratante é controladora; Pulso é operadora

- kind: decision
- true_on: 2026-08-22
- sources: PR #34
- supersedes: none
- tags: privacidade, lgpd, contrato

Em 22/08/2026 a direção contratual recomendada colocou a empresa contratante como controladora das finalidades comerciais e a Pulso como operadora sob instruções. O documento pediu validação jurídica na operação real em vez de tratar isso como conclusão universal. O desenho de produto seguiu essa separação entre quem decide a finalidade e quem trata o dado.

### Neon Managed Better Auth no piloto

- kind: decision
- true_on: 2026-08-24
- sources: PR #40
- supersedes: none
- tags: autenticação, piloto, custo

Em 24/08/2026 o piloto escolheu Neon Managed Better Auth para login por e-mail e senha, recuperação de senha e identidade de sessão. O motivo foi custo adicional zero no piloto, 60 mil MAU no plano Free e um fornecedor a menos. O risco do status Beta foi mitigado mantendo tenant e papel no domínio da Pulso, fora do SDK de autenticação: o provedor prova quem é o usuário, o banco da Pulso decide o que ele pode fazer.

### Railway, Neon e Cloudflare como arquitetura oficial do SaaS

- kind: decision
- true_on: 2026-08-26
- sources: PR #40
- supersedes: Supabase como banco do MVP
- tags: infraestrutura, arquitetura

Em 26/08/2026 a arquitetura oficial passou a Railway no backend, Neon no banco e Cloudflare na borda, substituindo a VPS com Supabase. Neon pago em produção evitava a pausa do projeto Free. Essa arquitetura foi substituída pela OCI em 25/09/2026.

### Não espelhar imagens de catálogo de terceiros

- kind: constraint
- true_on: 2026-08-26
- sources: PR #42
- supersedes: none
- tags: catálogo, direitos, piloto

Em 26/08/2026 a decisão do piloto foi não espelhar automaticamente imagens de catálogo de terceiros. O bot usa a curadoria aprovada como conhecimento e compartilha páginas oficiais como prévia. Imagem própria ou com autorização explícita pode entrar depois no storage do produto, porque material público não garante licença de redistribuição.

### Landing copia a mecânica da referência, não as alegações

- kind: decision
- true_on: 2026-08-27
- sources: PR #42
- supersedes: none
- tags: landing, marca, marketing

Em 27/08/2026 a landing comercial passou a copiar a mecânica de apresentação da referência analisada, com textos, telas e conversas do próprio produto. A regra junto foi não publicar depoimento, volume de clientes, taxa de conversão, percentual de ganho ou preço que não exista. Enquanto não houver piloto, a seção de histórias fica escondida ou marcada como cenário de uso.

### Assinatura do webhook sobre o corpo bruto

- kind: decision
- true_on: 2026-08-28
- sources: issue #48, PR #64
- supersedes: none
- tags: webhook, meta, segurança

Em 28/08/2026 a validação do webhook Meta ficou em HMAC-SHA256 sobre os bytes brutos do payload, usando o App Secret e comparação com timing seguro. O corpo bruto fica só em memória durante a validação e não é persistido. O GET de configuração confere o verify token e devolve o `hub.challenge` quando ele é válido.

### Tenant resolvido só pelo phone_number_id

- kind: decision
- true_on: 2026-08-28
- sources: issue #48, PR #64
- supersedes: none
- tags: multi-tenant, whatsapp

Em 28/08/2026 o tenant de uma mensagem recebida passou a ser resolvido apenas pelo `phone_number_id` cadastrado em `whatsapp_integrations`. Nenhum identificador escolhido pelo remetente define a empresa. A Meta pode agregar notificações, então o handler não deve assumir uma única entrada, mudança ou mensagem.

### Ingestão idempotente por tenant e ID externo

- kind: decision
- true_on: 2026-08-28
- sources: issue #48, PR #64
- supersedes: none
- tags: idempotência, webhook

Em 28/08/2026 a entrada de mensagem passou a ser idempotente por `(tenant_id, external_message_id)` e o handler trata o lote completo. A persistência acontece antes de qualquer processamento comercial posterior. O endpoint responde 200 a notificações aceitas, e a Meta reenvia o que falhou.

### SDK openai com structured outputs, sem multi-provider

- kind: decision
- true_on: 2026-08-28
- sources: issue #49, PR #65
- supersedes: none
- tags: ia, arquitetura

Em 28/08/2026 o Motor ficou no SDK oficial `openai` com `zodTextFormat`, schema estrito e sem abstração multi-provider. Refusal e saída inválida não viram ação de negócio nem mensagem ao cliente. Essa fronteira continuou valendo depois, já apontada para o Vercel AI Gateway.

### Fila de conversa no PostgreSQL, sem Redis

- kind: decision
- true_on: 2026-08-28
- sources: issue #49, PR #65
- supersedes: none
- tags: fila, banco, arquitetura

Em 28/08/2026 o worker passou a usar job persistido no PostgreSQL, um por conversa, com coalescência curta e row lock coordenado pelo banco. A decisão dispensou Redis ou broker no MVP. Se o processo morre antes do envio começar, o job pode ser retomado.

### Envio ambíguo não é reenviado automaticamente

- kind: constraint
- true_on: 2026-08-28
- sources: issue #49, PR #65
- supersedes: none
- tags: whatsapp, idempotência, risco

Em 28/08/2026 o runtime passou a preferir não reenviar quando o envio fica em estado ambíguo, para evitar mensagem duplicada. A Meta não oferece idempotency key controlada pelo cliente no envio, então a proteção é local. O identificador `wamid` retornado é persistido antes de a geração ser considerada concluída.

### Backblaze B2 como object storage S3

- kind: decision
- true_on: 2026-09-01
- sources: PR #87
- supersedes: external: Cloudflare R2 como armazenamento de mídia bruta
- tags: storage, infraestrutura, s3

Em 01/09/2026 a mídia bruta passou a usar a API S3 direto, por `@aws-sdk/client-s3`, com endpoint, região, bucket e credenciais por configuração. Backblaze B2 virou o padrão do ambiente controlado por dar 10 GB grátis e não exigir cartão no cadastro. Endpoint é sempre HTTPS, o bucket é privado e bytes brutos nunca entram em coluna PostgreSQL. A troca removeu só a validação específica do R2, sem criar camada própria de providers.

### Vercel AI Gateway como saldo de IA

- kind: decision
- true_on: 2026-09-03
- sources: PR #87
- supersedes: none
- tags: ia, custo, gateway

Em 03/09/2026 a Pulso passou a gastar os créditos do Vercel AI Gateway em vez de comprar saldo direto na OpenAI. O Motor mantém o SDK e o schema, trocando apenas autenticação, base URL e slug do modelo. A chave tem nome próprio, `AI_GATEWAY_API_KEY`, para não esconder a origem da credencial. Saldo zerado devolve 402, e o orçamento por chave limita o gasto.

### Transcrição padrão aceita OGG do WhatsApp

- kind: decision
- true_on: 2026-09-04
- sources: PR #87
- supersedes: external: openai/gpt-4o-mini-transcribe como modelo padrão de transcrição
- tags: áudio, transcrição, custo

Em 04/09/2026 o default de transcrição passou a ser `google/gemini-3.5-transcribe`, porque a OpenAI não lista OGG entre os formatos aceitos. Voice note do WhatsApp chega como `audio/ogg` e o caminho anterior respondia 400 antes de transcrever. A troca evita ffmpeg e transcodificação; o custo maior fica em centavos por mês no volume do piloto. Modelo configurado explicitamente continua prevalecendo sobre o default.

### Pulso Human Conversation v1

- kind: decision
- true_on: 2026-09-13
- sources: issue #156, PR #99
- supersedes: none
- tags: conversa, produto, estilo

Em 13/09/2026 o teste real mostrou resposta correta e robótica, e a correção passou a ser um contrato de conversa observável, o Pulso Human Conversation v1. Reagir antes de vender, uma ideia por vez, ser curto por padrão e adaptar o tom à situação viraram regra, não adjetivo. O contrato é pequeno e não substitui Motor nem Playbook.

### Reconhecimento não é prefixo; não repetir o cliente

- kind: constraint
- true_on: 2026-09-13
- sources: PR #99
- supersedes: none
- tags: conversa, estilo

Em 13/09/2026 ficou definido que "Entendi", "Perfeito" e "Claro" não são prefixo automático e que o bot não repete o cliente por padrão. Reconhecer só entra quando acrescenta algo; repetir só quando há ambiguidade, risco ou dado que precisa ser validado. Empatia precisa citar a consequência concreta que a pessoa descreveu, não uma frase universal.

### Zero perguntas é uma resposta válida

- kind: constraint
- true_on: 2026-09-13
- sources: PR #99
- supersedes: none
- tags: conversa, qualificação

Em 13/09/2026 zero perguntas passou a ser resposta válida. O bot pergunta só quando a informação desbloqueia resposta melhor, próximo passo ou venda real, e conecta a pergunta ao que o cliente acabou de dizer. O limite de uma pergunta principal continua.

### Voz do tenant na seção do Playbook, sem novo subsistema

- kind: decision
- true_on: 2026-09-13
- sources: PR #99
- supersedes: none
- tags: playbook, personalização

Em 13/09/2026 a voz por tenant ficou na seção de estilo do Playbook versionado, sem tabela, serviço ou segundo agente. A seção registra formalidade, tratamento, contrações permitidas, tamanho padrão, política de emoji, palavras proibidas e exemplos bons e ruins. Exemplos reais anonimizados valem mais que lista de adjetivos.

### Sem agente humanizador, atraso artificial ou fine-tuning

- kind: decision
- true_on: 2026-09-13
- sources: PR #99
- supersedes: none
- tags: conversa, arquitetura, custo

Em 13/09/2026 a recomendação foi não criar agente humanizador, não aumentar atraso artificialmente, não fingir digitação e não fazer fine-tuning de estilo. A mudança mínima correta foi especificar e testar a conversa como já se faz com preço e handoff. Segunda chamada só para reescrever texto e fine-tuning ficaram registrados como não justificados antes de testar a primeira opção.

### Naturalidade como gate de eval

- kind: decision
- true_on: 2026-09-13
- sources: issue #156, PR #99, PR #157
- supersedes: none
- tags: evals, conversa, qualidade

Em 13/09/2026 a naturalidade passou a ser dimensão bloqueante de eval, com rubrica de 1 a 5 e checks objetivos como abertura repetida, tamanho, turnos que terminam em pergunta e sobreposição com a fala do cliente. Uma resposta não é aprovada pela média se violar guardrail de preço, pagamento, garantia, privacidade ou handoff. Em 22/09/2026 a revisão de skills manteve a exigência de reprovar resposta correta e robótica.

### Dor, solução e próximo passo antes de perguntar

- kind: decision
- true_on: 2026-09-14
- sources: PR #106
- supersedes: none
- tags: conversa, vendas

Em 14/09/2026 o comportamento da demonstração passou a ser dor do cliente, resposta direta, como a Pulso resolve e próximo passo. O bot só pergunta quando falta informação que bloqueia a resposta ou o avanço. Mostrar valor vem antes de investigar.

### Uma bolha, até trezentos caracteres, no máximo uma pergunta

- kind: constraint
- true_on: 2026-09-14
- sources: PR #106
- supersedes: none
- tags: conversa, formato

Em 14/09/2026 a meta experimental ficou em uma bolha por turno, duas quando separar melhora a leitura e até cerca de 300 caracteres no total. Uma terceira bolha só com explicação pedida pelo cliente. Os números foram marcados como limite de experimento a ajustar com conversa real, não verdade universal.

### Abertura determinística, sem botões

- kind: decision
- true_on: 2026-09-14
- sources: PR #106
- supersedes: none
- tags: conversa, onboarding

Em 14/09/2026 a abertura de três mensagens com três botões foi substituída por uma ou duas mensagens de texto determinísticas. A pessoa escreve livremente e o Motor infere a rota. Os botões de contratar, ver como funciona e tirar dúvidas saíram da primeira entrada.

### Três modos de conversa e profundidade progressiva

- kind: decision
- true_on: 2026-09-14
- sources: PR #106
- supersedes: none
- tags: conversa, posicionamento

Em 14/09/2026 a conversa da Pulso ganhou três modos: prospect novo, cliente existente ou suporte, e pessoa testando a demonstração. O modo de suporte não vende a Pulso de novo, e a demonstração responde ao cenário em vez de explicar o sistema. A profundidade é progressiva: resposta simples para dúvida simples e Playbook citado só quando o caso específico pede.

### Sessão de 30 minutos e retomada só inbound

- kind: decision
- true_on: 2026-09-14
- sources: PR #106
- supersedes: none
- tags: sessão, whatsapp, inbound

Em 14/09/2026 a sessão de atendimento passou a terminar depois de 30 minutos sem resposta do contato, sem perder a oportunidade e sem follow-up automático. Quando a pessoa volta, a Pulso retoma com uma pergunta curta de continuidade e preserva histórico e resumo comercial. O relógio é inbound-only: ele não autoriza a Pulso a mandar mensagem sozinha.

### Campo interno do schema nunca chega ao cliente

- kind: constraint
- true_on: 2026-09-14
- sources: PR #106
- supersedes: none
- tags: conversa, guardrail, bug

Em 14/09/2026 uma captura real mostrou campo interno do schema saindo na mensagem ao cliente. A correção combinada foi guard de runtime para barrar nome de campo nas partes da resposta e eval de regressão. Nomes como `intent`, `commercial_stage`, `temperature`, `next_best_action` e `knowledge_status` passaram à lista proibida de saída.

### Sem pacote de skills de vendas de terceiros

- kind: decision
- true_on: 2026-09-22
- sources: PR #157
- supersedes: none
- tags: skills, eve, decisão

Em 22/09/2026 a busca não encontrou skill oficial de vendedor de WhatsApp que servisse à Pulso, e a decisão foi não instalar pacote de vendas de terceiros. O comportamento comercial é produto e fica versionado no próprio repositório, coberto por eval real. Os repositórios oficiais servem de referência de formato, com skill pequena, gatilho claro e instrução específica.

### Contexto limpo com precedência declarada

- kind: constraint
- true_on: 2026-09-22
- sources: PR #157
- supersedes: none
- tags: contexto, ia, guardrail

Em 22/09/2026 o maior risco apontado não era falta de contexto, e sim contexto demais e fontes conflitantes. A regra ficou carregar só Playbook ativo e histórico útil ao turno, eliminar versão antiga antes do Context Pack e marcar contexto que pertence a outro Playbook. Research, audit e plano não são fonte operacional em runtime.

### Conversa humana de WhatsApp sem caricatura

- kind: preference
- true_on: 2026-09-22
- sources: PR #157
- supersedes: none
- tags: conversa, estilo, whatsapp

Em 22/09/2026 a conversa humana de WhatsApp ficou com regra própria: microacolhimento antes do próximo passo quando há emoção, português brasileiro coloquial sem caricatura e no máximo um emoji. Em cancelamento, pagamento problemático, garantia ou reclamação séria, emoji não é o padrão. Um "oi" não recebe catálogo nem apresentação institucional, e o nome do cliente aparece de vez em quando, não em toda mensagem.

### Eve em modo econômico com DeepSeek

- kind: decision
- true_on: 2026-09-24
- sources: PR #154, PR #188
- supersedes: GPT-5.6 Luna como modelo inicial do Motor
- tags: ia, modelo, custo

Em 24/09/2026 o Sales Brain passou a rodar na Eve em modo econômico, com o modelo servido pelo Vercel AI Gateway. O modelo operacional registrado no ambiente é `deepseek/deepseek-v4.1-flash`, confirmado em smoke real com a Eve. Esta escolha substituiu o `gpt-5.6-luna` de agosto.

### Runtime gratuito na OCI

- kind: decision
- true_on: 2026-09-25
- sources: PR #197
- supersedes: Railway, Neon e Cloudflare como arquitetura oficial do SaaS
- tags: infraestrutura, oci, custo

Em 25/09/2026 o runtime da Pulso saiu do Railway e foi para uma VM ARM64 gratuita da OCI, exposta por Cloudflare Tunnel. O motivo foi o mesmo de agosto: evitar custo recorrente antes do primeiro pagamento. O banco continuou no Neon, e o painel passou a ser servido da mesma instância em 29/09/2026.

### Oferta padrão com personalização paga

- kind: decision
- true_on: 2026-10-15
- sources: PR #244
- supersedes: none
- tags: produto, oferta, escopo

Em 15/10/2026 a proposta foi transformar a oferta principal em atendimento e preparação de oportunidade pelo WhatsApp para pequenos prestadores de serviço. O cliente preenche campos simples, testa e conecta um número autorizado; integração e fluxo fora do pacote viram serviço contratado com escopo, preço e aceite. O primeiro lote deveria atender um único segmento ou um processo muito semelhante, não vários setores ao mesmo tempo.

### Demonstrar antes de cobrar

- kind: decision
- true_on: 2026-10-15
- sources: PR #244
- supersedes: none
- tags: comercial, cobrança, ativação

Em 15/10/2026 a regra comercial proposta foi demonstrar antes de cobrar e começar o período pago quando a ativação acordada terminar. A ativação deveria distinguir conta criada, informação aprovada, canal autorizado, número conectado, teste concluído e IA habilitada. Cobrar tratando "conta criada" como "canal funcionando" foi descartado.

### Coexistence só para contas elegíveis

- kind: decision
- true_on: 2026-10-15
- sources: PR #244
- supersedes: none
- tags: whatsapp, coexistence, canal

Em 15/10/2026 a proposta era oferecer Coexistence do WhatsApp Business App para contas elegíveis, mantendo a API com painel como alternativa. O número permanece da empresa, e número inelegível não é convertido nem migrado silenciosamente. Em 10/11/2026 o Brian adiou a coexistência e manteve só a Cloud API oficial.

### Assumir antes de responder é o caminho controlado

- kind: decision
- true_on: 2026-10-15
- sources: PR #244
- supersedes: none
- tags: handoff, whatsapp, controle

Em 15/10/2026 a decisão de desenho foi que assumir a conversa no painel é o caminho controlado, e mensagem enviada direto do aplicativo é defesa adicional. Só o primeiro bloqueia resposta nova antes de o humano digitar, porque o evento de mensagem do aplicativo pode chegar depois de uma resposta já iniciada. Com observação de eventos degradada, a Pulso precisa sinalizar e oferecer pausa explícita.

### Sem despesa recorrente antes do primeiro pagamento

- kind: preference
- true_on: 2026-10-20
- sources: PR #251
- supersedes: none
- tags: custo, infraestrutura, preferência

Em 20/10/2026 a regra comercial ficou evitar despesa recorrente de infraestrutura até receber o primeiro pagamento de cliente. Isso inclui não criar contas ou e-mails novos para contornar limite de plano gratuito. Também ficou explícito não prometer disponibilidade 24/7 no Neon Free.

### Polling de 250 ms impedia o scale-to-zero do Neon

- kind: finding
- true_on: 2026-10-20
- sources: PR #251
- supersedes: none
- tags: banco, performance, custo

Em 20/10/2026 a análise do código mostrou worker de vendas e de notificação com `setInterval` de 250 ms chamando o banco mesmo com fila vazia. O efeito é manter o Neon acordado e inviabilizar o scale-to-zero; a 0,25 CU, 100 CU-horas cobrem 400 horas de banco acordado. A orientação foi reduzir polling ocioso sem perder latência, idempotência, retomada e handoff.

### Quota do Neon Free suspendeu a base do piloto

- kind: finding
- true_on: 2026-10-20
- sources: PR #244, PR #251
- supersedes: none
- tags: banco, ambiente-controlado, incidente

Em 20/10/2026 a verificação na OCI encontrou API, painel e túnel ativos, mas o endpoint de prontidão respondendo 503 por erro de banco. O log indicou quota excedida, e a base `pulso-controlled` do Neon estava suspensa com 110,09 CU-horas consumidas de 100. O ambiente controlado ficou com snapshot manual e o projeto secundário praticamente vazio.

### Pulso 2.0: o cliente configura e publica

- kind: decision
- true_on: 2026-10-20
- sources: PR #244
- supersedes: external: publicação de Playbook apenas pela equipe Pulso, sem configuração pelo cliente
- tags: produto, self-service, painel

Em 20/10/2026 a proposta de redesenho passou a configuração para o cliente: ele preenche dados simples, testa o atendente e publica versões do próprio assistente. O termo Playbook pode sair da interface, mas a estrutura versionada de conhecimento permanece por baixo. A plataforma conserva um motor seguro e comum, com simulador usando o mesmo motor e o rascunho do tenant, sem mensagem real nem mutação comercial.

### Publicação versionada; rascunho não altera o bot ativo

- kind: decision
- true_on: 2026-10-20
- sources: PR #244
- supersedes: none
- tags: playbook, publicação, governança

Em 20/10/2026 a publicação ficou com confirmação explícita do OWNER, versão imutável e rollback seguro. Salvar rascunho nunca altera automaticamente o bot ativo. Sem versão ativa válida, a resposta externa é bloqueada ou escalada para humano, em vez de improvisada.

### Não remover tabela ou permissão antiga sem migração testada

- kind: constraint
- true_on: 2026-10-20
- sources: PR #244
- supersedes: none
- tags: migração, banco, rollback

Em 20/10/2026 a regra de migração foi não remover tabela nem permissão antiga sem migração testada. O piloto anterior fica congelado para rollback e só é desativado após substituição comprovada. Campanha outbound, construtor visual amplo, marketplace de integrações e billing SaaS completo ficaram adiados.

### Número Meta do piloto não precisa ser comprado de novo

- kind: finding
- true_on: 2026-10-20
- sources: PR #244
- supersedes: none
- tags: meta, ambiente-controlado

Em 20/10/2026 o ambiente controlado constatou que o número Meta não precisa ser comprado de novo para inicializar uma base limpa. O caminho proposto é rodar migrations, criar identidade real no provedor de autenticação, vincular OWNER e PLATFORM_ADMIN, configurar tenant de teste e reconectar o Phone Number ID atual. Não criar webhook duplicado nem trocar `DATABASE_URL` sem teste de rollback.
