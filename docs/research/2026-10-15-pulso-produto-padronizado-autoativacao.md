# Pulso: diagnóstico e proposta de produto padronizado com autoativação

Data da análise: 15/10/2026, America/Sao_Paulo.

**Status: PESQUISA E PROPOSTA PARA DISCUSSÃO.** Este documento não aprova uma nova spec, não altera o Product Definition Gate, não cria requisitos de implementação e não autoriza merge, deploy, mudança do Gate ou conexão de números reais.

A marca canônica encontrada no repositório é Pulso; o proprietário a chamou de Pulse nesta solicitação.

## 1. Decisão recomendada

Aproveitar o Motor existente e transformar a oferta principal em **atendimento e preparação de oportunidades pelo WhatsApp para pequenos prestadores de serviços**. A empresa assina um pacote definido, preenche informações em campos simples, testa e conecta um número autorizado. Integrações e fluxos fora desse pacote são serviços profissionais com escopo, preço e pagamento próprios.

A meta deve ser reduzir o trabalho da equipe Pulso por nova conta. Atender 100% dos tipos de negócio, dos processos ou das exceções tornaria essa meta inviável. O produto precisa declarar para quem funciona, quais informações usa e quando depende do dono da empresa.

O benefício proposto é concreto: responder dúvidas recorrentes, entender o pedido, reunir os dados necessários para orçamento e entregar o contexto ao responsável. Vendas concluídas podem continuar sendo registradas; uma promessa universal de substituir todo vendedor ou fechar toda venda sozinha não deve comandar o primeiro pacote.

## 2. Pedido e entendimento

O proprietário relata desgaste ao estruturar, adaptar e testar uma solução para um cliente que pode desistir ou não pagar. Deseja aquisição pelo site/Instagram, assinatura e ativação com pouca intervenção, preservando uma oferta separada para especializações.

Isso aponta para quatro objetivos:

- obter compromisso comercial antes de trabalho particular;
- tornar configuração diferente de desenvolvimento;
- entregar o primeiro valor com poucas etapas;
- permitir que mais clientes entrem sem crescimento proporcional de horas da equipe.

Não foi comprovado por que Daniel reduziu seu interesse, se houve pagamento, qual seria seu orçamento ou se existem outros clientes dispostos a contratar. A desistência relatada é um sinal para investigar o processo comercial; não prova, sozinha, que todo o produto ou o mercado foi invalidado.

## 3. Cobertura e limites da varredura

### Material acessado

- Conta GitHub confirmada como **brnprotagonist**.
- Árvore completa da main do Modelo-Chat-Bot: **287 arquivos**, dos quais **117 em docs/**, sem truncamento da árvore.
- Snapshot de referência: **2667a53d67664a8ee8cb403d90a0e83d71065fd8**, de 29/09/2026.
- Inventário completo das **242 entradas existentes** de issues e pull requests: 69 issues e 173 PRs. Foram analisados títulos, estados, requisitos abertos e registros relacionados à prontidão comercial, implantação e Gate; isso não equivale a ler cada comentário de cada entrada.
- Leitura dos documentos centrais de produto, domínio, operação, Playbooks Robinson e demonstração, landing, métricas e especialização.
- Inspeção estática adicional de código por revisão independente, com evidências na seção técnica.
- Conteúdo e diffs das PRs abertas #202, #226, #230 e #242, usados como evidência datada, sem tratá-los como alterações integradas.
- Leitura de **seis chats relacionados ao projeto**, além do pedido atual.
- Inventário dos repositórios relacionados Tapecaria-Robinson-Robinson e raquetada-bot e leitura de seus contextos relevantes.
- Pesquisa em páginas oficiais da Meta, Manychat, Blip e Zenvia.

### Limites importantes

O catálogo de chats disponibilizou os 50 chats mais recentes e não ofereceu paginação para chats ativos mais antigos. A busca de arquivos retornou sources/ vazio. As listas de chats arquivados acessíveis estavam vazias. Portanto, **não existe base para afirmar acesso a todos os chats históricos**.

Foi feito inventário de todos os arquivos da main, com leitura aprofundada das partes relevantes à mudança de produto. Não foi feita revisão linha a linha de todos os arquivos, testes, imagens ou de todas as branches. Os repositórios de jogos e outros projetos sem relação com a Pulso não foram usados como requisito deste diagnóstico.

Não houve execução de testes do produto, acesso ao banco de produção, envio de WhatsApp, medição de carga, avaliação paga de IA nem confirmação atual dos serviços hospedados. Resultados operacionais de setembro/outubro citados são registros históricos, não um novo smoke.

O proprietário informou que o Gate está offline e autorizou expressamente o uso de outros acessos nesta revisão. A estrutura existente foi preservada.

## 4. O que a Pulso já é

O README define a Pulso como vendedor virtual especializado por empresa para WhatsApp. CONTEXT.md separa **Motor**, comportamento reutilizável, de **Playbook Comercial**, fatos e limites de uma empresa. A arquitetura já prevê infraestrutura compartilhada e isolamento entre empresas.

Isso é valioso: o projeto não exige, por definição, reescrever um bot por cliente. O problema principal está na quantidade de trabalho humano para preparar, aprovar, publicar e operar cada configuração.

O núcleo documentado inclui:

- canal oficial WhatsApp Cloud API;
- autenticação administrativa e permissões;
- conversas, contatos e oportunidades;
- classificação comercial com motivo e próxima ação;
- fotos, áudios e documentos;
- aprovação humana de orçamento;
- separação de comprovante e pagamento confirmado;
- controle explícito entre IA e atendente humano;
- memória comercial e retenção;
- painel e avaliações de comportamento.

Essas capacidades são uma base a preservar e verificar no candidato de release. Sua existência documentada não significa que o fluxo completo esteja comprovado hoje para clientes independentes.

Fontes: [README](../../README.md), [glossário](../../CONTEXT.md), [estado atual](../CURRENT-STATE.md), [decisões](../PRODUCT-DECISIONS.md).

## 5. O desalinhamento central

A intenção comercial atual e o MVP aprovado perseguem modelos diferentes.

| Ponto | Modelo documentado | Modelo desejado |
| --- | --- | --- |
| Entrada | Diagnóstico e conversa com a equipe | Entender oferta, experimentar e contratar |
| Configuração | Pesquisa, questionário, consolidação e revisão | Campos e opções dentro de um pacote |
| Conhecimento | Playbook publicado pela Pulso | Conteúdo do cliente validado em fluxo guiado |
| Cobrança | Billing SaaS fora do MVP | Assinatura recorrente |
| Canal | Vinculação operacional acompanhada | Autorização e conexão guiadas |
| Personalização | Parte central da implantação | Configuração comum incluída; exceção contratada |
| Sucesso | Piloto completo de uma empresa específica | Ativação e resultado repetíveis em várias empresas |

O Product Definition Gate lista **billing SaaS e onboarding self-service fora do MVP**. A publicação do Playbook é controlada pela equipe Pulso, sem editor/publicação pelo proprietário.

A landing reforça esse processo: apresenta diagnóstico, entendimento do negócio, configuração, testes e início acompanhado. Seus botões levam ao WhatsApp; o README da landing registra valor sob consulta. A demonstração comercial também encaminha contratação e condições para humano.

Logo, apenas acrescentar um botão de assinatura manteria a implantação manual por trás da fachada.

Fontes: [gate aprovado](../PRODUCT-DEFINITION-GATE.md), [especialização](../product/PLAYBOOK-SPECIALIZATION.md), [painel](../product/ADMIN-PANEL.md), [landing](../../landing/index.html), [README da landing](../../landing/README.md), [Playbook Demo](../clients/pulso-demo/PLAYBOOK.md).

## 6. Três caminhos possíveis

| Caminho | Benefício | Custo ou limitação |
| --- | --- | --- |
| **Produto padrão para um perfil de prestador de serviços, com personalização paga à parte** | Reaproveita orçamento, fotos, contexto e handoff; permite uma oferta demonstrável | Exige escolher o público e recusar exceções no plano padrão |
| Plataforma genérica de automações para qualquer negócio | Mercado potencial amplo | Mais combinações, integrações e suporte; concorrência forte; maior esforço antes de receita |
| Serviço de implantação com pacote fixo | Pode gerar receita com menor mudança técnica imediata | Continua dependendo de horas da equipe; não atende sozinho o objetivo final |

**Recomendação:** primeiro caminho. O terceiro pode ser uma etapa curta de validação comercial, com limites de esforço explícitos, sem virar a operação permanente.

O segundo caminho contraria a preocupação principal do proprietário: investir muito antes de conhecer disposição de pagar e custo de servir.

## 7. Público inicial e promessa

Hipótese inicial: pequenos negócios que recebem pedidos de serviço pelo WhatsApp, repetem respostas e precisam de informações ou fotos antes de preparar orçamento. Tapeçarias e outros serviços de reforma/manutenção são exemplos para pesquisar, não mercados validados por este relatório.

Para o primeiro lote, escolher **um único segmento ou um único processo muito semelhante**. Não lançar simultaneamente um pacote para restaurantes, clínicas, imobiliárias, e-commerce e oficinas.

Critérios de entrada propostos:

- já recebe demanda pelo WhatsApp;
- tem perguntas e pedidos recorrentes;
- consegue preencher suas informações básicas;
- aceita usar o painel para assumir e decidir exceções;
- não exige integração particular para o primeiro benefício;
- pode autorizar seu número e seus ativos na Meta;
- vê valor em organizar o pedido antes de um humano orçar.

Uma promessa candidata para validação é: **“Seu WhatsApp responde às dúvidas e reúne o que você precisa para preparar um orçamento, mesmo quando você está ocupado.”**

Essa frase é uma hipótese de posicionamento, não uma alegação já comprovada de economia ou conversão.

O resultado vendido deve ser “pedido organizado e cliente bem atendido”. Quando o preço depende da análise do proprietário, essa decisão humana pertence à operação do cliente e não exige um projeto técnico diferente.

## 8. Fronteira entre configuração e customização

| Incluído na assinatura padrão | Serviço contratado separadamente |
| --- | --- |
| Nome, apresentação e identidade básica | Integração com ERP, CRM ou sistema proprietário |
| Horários, região atendida e contatos | Regras comerciais que o modelo de dados não representa |
| Serviços e dúvidas frequentes em formato simples | Fluxos com múltiplas aprovações e departamentos |
| Preços fixos aprovados ou opção “sob orçamento” | Cálculo particular de preço ou disponibilidade |
| Campos necessários para preparar um pedido | Execução de agenda em sistema externo |
| Tom entre poucas opções aprovadas | Canal adicional que ainda não existe no produto |
| Handoff, pausa da IA e histórico | Migração ou implantação excepcional |
| Alterar as próprias informações dentro do formato | Consultoria e produção especial de conteúdo |

Uma informação diferente não é uma funcionalidade diferente. Trocar endereço, horários ou preço aprovado não deve exigir analista, edição de prompt ou PR por cliente.

A padronização precisa existir em três níveis: contrato comercial, experiência de configuração e comportamento do sistema. Um template de prompt sozinho não resolve.

Não oferecer “treinamento ilimitado”, “adaptação a qualquer processo” ou promessa de disponibilidade exata sem fonte operacional. Revisões de preferências puramente estilísticas não podem virar uma implantação infinita.

## 9. Produto padrão candidato

Começar com **um plano principal** e uma oferta separada de personalização. Adicionar faixas somente quando houver diferença observada de volume ou equipe.

O plano inicial deveria conter:

- uma empresa e um número de WhatsApp;
- atendimento receptivo e respostas baseadas em informações aprovadas;
- captura de dados do pedido e mídia compatível com o processo;
- organização da oportunidade e aviso ao responsável;
- painel, handoff e pausa da IA;
- configuração simples de informações;
- visibilidade do consumo e cancelamento;
- ajuda curta para os erros mais comuns.

Quantidade de usuários, serviços, perguntas e franquia de uso ainda precisa ser definida com dados. Estabelecer limites finitos antes da venda; não preencher esses números como se já tivessem sido medidos.

Orçamento humano, envio de preço aprovado e registro de pagamento existentes podem continuar disponíveis conforme o perfil. Não é necessário expor todas as capacidades do motor na primeira experiência.

Fora da primeira oferta proposta: campanhas, recuperação outbound, integrações particulares, agendamento real com agenda externa, estoque em tempo real, automação bancária, construtor genérico de fluxos e atendimento nativo no Instagram.

O Instagram pode começar como canal de divulgação e aquisição. Isso não obriga que as DMs do Instagram sejam atendidas pelo produto na primeira versão.

## 10. Jornada de ativação proposta

Fluxo alvo:

1. Pessoa vê a mesma demonstração que representa o produto vendido.
2. Confere para quem serve, limitações, preço e consumo.
3. Cria conta e preenche o básico em um modelo pronto.
4. Testa em uma simulação isolada, sem precisar conectar seu número.
5. Revisa as informações extraídas ou digitadas e confirma os fatos comerciais.
6. Passa pela verificação de compatibilidade e autorização do canal.
7. Contrata e conclui a ativação segundo uma regra de cobrança explícita.
8. Realiza um teste de recebimento e resposta em seu próprio número.
9. Acompanha atendimentos, pendências e consumo.

O momento exato de cobrança precisa ser escolhido. Sugestão: demonstrar valor antes de cobrar e deixar claro quando o período pago começa, especialmente se a autorização do canal estiver pendente. Não cobrar silenciosamente como se “conta criada” significasse “canal funcionando”.

A ativação deve distinguir: conta criada, informações aprovadas, canal autorizado, número conectado, teste concluído e IA habilitada. Se uma etapa falhar, o usuário precisa saber a causa e o próximo passo.

A entrada de informações pode futuramente aceitar site ou documento, mas a extração produz um **rascunho para confirmação**, não uma fonte comercial automaticamente aprovada. Importações irrestritas também aumentam suporte e risco de informação incorreta.

A publicação por conta própria implica uma mudança deliberada do contrato atual de Playbook. Uma proposta mínima é gerar versões imutáveis a partir de campos permitidos, validar antes de publicar e preservar as proteções financeiras e de handoff. Não oferecer edição livre das instruções do sistema.

## 11. WhatsApp: o trabalho que uma tela de assinatura não elimina

O exemplo oficial da Meta demonstra Embedded Signup para conectar empresas e administrar WABAs. A coleção oficial também descreve revisão do aplicativo e acesso avançado. Portanto, autoativação exige provar a integração da Pulso com empresas externas, além de construir o formulário.

Fontes: [exemplo oficial da Meta](https://github.com/fbsamples/business-messaging-sample-tech-provider-app/blob/main/README.md), [coleção oficial Embedded Signup](https://www.postman.com/meta/whatsapp-business-platform/documentation/du6gzjv/embedded-signup).

Antes de prometer ativação automática, confirmar:

- situação do app e da empresa provedora;
- permissões e revisão necessárias ao fluxo escolhido;
- autorização, propriedade e estado dos ativos de cada cliente;
- armazenamento e renovação/revogação de credenciais;
- compatibilidade do número existente e eventual coexistência;
- roteamento e envio correto para duas empresas independentes;
- recuperação de falhas e desconexão segura.

Esses pontos não foram verificados no painel Meta nesta análise. Parte da documentação técnica apresentou indisponibilidade/429; a lista exata vigente de permissões e exigências permanece uma verificação de implementação.

A política oficial mantém a janela de 24 horas para respostas sem template e requer templates aprovados fora dela, além de um caminho claro de escalonamento. A oferta inicial receptiva reduz dependências, mas não remove essas regras. [Política oficial](https://whatsappbusiness.com/policy/).

Não prometer que todo número terá conexão imediata. O objetivo operacional deve ser alta taxa de ativação sem intervenção, acompanhada de recuperação compreensível para os casos que dependem da Meta.

## 12. O que o mercado confirma e o que não confirma

| Referência oficial | Evidência útil para a decisão |
| --- | --- |
| [Manychat](https://manychat.com/pricing) | Oferece contratação, templates, automações e planos por contatos ativos, com excedentes e limites de equipe/canais |
| [Blip Go](https://www.blip.ai/blip-go/) | Oferta próxima à ideia: pequeno negócio, IA no WhatsApp, configuração guiada e teste; declara limites de adequação, como integrações complexas e múltiplos canais |
| [Blip Plataforma](https://www.blip.ai/planos/) | Mostra outra camada de oferta, com planos e operações mais amplas |
| [Zenvia](https://zenvia.com/precos/) | Separa componentes como software, pacote de canais, ativação e consumo conforme a contratação |

Consulta em 15/10/2026. Essas páginas são mutáveis; descrições comerciais do fornecedor não são validação independente de qualidade.

**Inferência:** assinatura e configuração pelo cliente já são condições presentes no mercado. Diferenciação plausível da Pulso seria fazer um processo específico funcionar com pouco esforço, contexto útil e clareza de resultado. Essa hipótese ainda precisa de clientes pagantes.

Não recomendo transformar o projeto em uma cópia menor de toda a Manychat/Blip/Zenvia. A comparação serve para escolher foco e observar expectativas de onboarding, limites e cobrança.

## 13. Receita, consumo e proteção contra trabalho não pago

Separar três receitas/custos:

1. **Assinatura da Pulso:** acesso contínuo ao pacote.
2. **Consumo:** IA, mensagens faturáveis, mídia e outros recursos com limites claros.
3. **Serviço profissional:** trabalho com começo, entrega e aceite próprios.

O Pix que a empresa cadastrada recebe de seus consumidores é diferente da cobrança recorrente que a Pulso recebe pela assinatura. A existência do primeiro não implementa o segundo.

O piso de preço depende de custo variável, parcela da infraestrutura, taxas, suporte e margem pretendida. O custo do tempo do fundador deve entrar na conta, mesmo quando o servidor usa plano gratuito. Medir separadamente onboarding, suporte recorrente e desenvolvimento de exceções.

Não há dados suficientes neste levantamento para recomendar um preço final lucrativo. Testar disposição de pagar por uma oferta escrita antes de usar preço de concorrente como justificativa.

Há divergência entre a página comercial da Meta e a ajuda da Manychat sobre mensagens de serviço na consulta atual. A primeira descreve isenções; a segunda publica cobrança/franquia em seu ambiente. Não tratar tarifa de fornecedor como tarifa bruta da Meta e não assumir custo zero em todas as conversas. Confirmar contrato e cobrança efetiva da rota escolhida antes de fixar franquia e margem. [Meta](https://whatsappbusiness.com/products/platform-pricing/), [Manychat](https://help.manychat.com/hc/en-us/articles/14281380243740-WhatsApp-pricing-guide).

Medidas comerciais propostas:

- demonstrar a versão padrão, não produzir uma versão gratuita especial para cada interessado;
- cobrar pelo trabalho particular antes de desenvolvê-lo;
- registrar escopo, dependências, aceite e limite de revisões;
- cobrar diagnóstico técnico quando a personalização exigir investigação;
- não permitir que o plano básico vire consultoria ilimitada;
- manter melhoria geral do produto separada de promessa individual;
- oferecer cancelamento claro e política explícita para ativação que dependa de terceiros.

Autosserviço reduz algumas tarefas; aquisição, suporte, confiança, cobrança e retenção continuam existindo. “Vender sozinho” deve significar que uma parcela crescente contrata e ativa sem conversa comercial individual, não ausência de operação.

## 14. Gate: o que é, o que permanece e o que substituir

O Gate é uma ferramenta de desenvolvimento e operação usada pelo assistente. **Não é o chatbot do cliente nem a camada de inteligência do atendimento.**

O estado atual documentado coloca API, Eve e painel na OCI; Neon guarda dados, B2 guarda mídia e a Meta é o canal. A PR #242 registra o retorno do Gate ao Windows e afirma independência da Pulso em relação ao PC. Esse registro é histórico e ainda está em PR aberta.

A indisponibilidade do Gate informada pelo proprietário limita esta forma de operar. Ela não demonstra, por si só, indisponibilidade do atendimento da Pulso; o runtime não foi consultado nesta revisão.

| Atividade ligada ao Gate | Papel atual | Alternativa para avaliar, sem migração nesta tarefa |
| --- | --- | --- |
| Ler/alterar arquivos, Git, commits e PRs | Desenvolvimento | Ambiente local autorizado e integração direta GitHub; usados nesta revisão |
| Worktrunk/worktrees | Isolar tarefas de implementação | Git worktree ou ferramenta equivalente no ambiente de desenvolvimento |
| Codex handoff | Segunda análise de engenharia | Revisão independente somente leitura pelo acesso disponível |
| Agent Browser | Automação de navegador | Navegador conectado disponível, preservando autorizações |
| Skills de redação e operação | Instruções de trabalho | Skills disponíveis e procedimentos versionados; não são dependência do chatbot |
| SSH para OCI | Deploy, diagnóstico e recuperação | Acesso operacional independente e protegido; futura automação só se justificada |
| Rodar checks quando Actions não inicia | Validação de engenharia | Concluir o fallback reproduzível da #176; não fingir checks aprovados |
| Preparar cliente e Playbook por intervenção do operador | Implantação | Fluxo de configuração/validação/publicação no próprio produto |
| Conectar ativos Meta por intervenção do operador | Implantação do canal | Fluxo autorizado de onboarding Meta integrado ao produto |

Não há motivo identificado para substituir o Gate dentro do atendimento de cada cliente: ele não deveria participar desse caminho. O que precisa sair da dependência pessoal do operador é o provisionamento repetitivo.

A pesquisa também encontrou instruções antigas apontando outro repositório local e paths Windows de outro usuário, enquanto o repositório confirmado é Modelo-Chat-Bot. Tratar esses caminhos como contexto histórico, não como prova de checkout ou serviço existente nesta máquina.

Fontes: [estado atual](../CURRENT-STATE.md), [operação OCI](../../ops/README.md), [PR #242](https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/242), [PR #230](https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/230), [issue #176](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/176).

## 15. Lacunas técnicas confirmadas na análise estática

A leitura independente foi conferida nos pontos materiais do código. “Não identificado” se refere ao snapshot inspecionado, não à inexistência em qualquer ambiente ou branch.

| Capacidade | Estado observado | Consequência para a nova oferta |
| --- | --- | --- |
| Criar empresa | Existe em POST /api/platform/tenants, exigindo administrador da plataforma | Reaproveitar a transação, mas projetar identidade, autorização e provisionamento da entrada pública |
| Acesso do proprietário | Cadastro/aceite de convite existente | Aceitar convite não equivale a contratar e ativar uma empresa |
| Assinatura da Pulso | Checkout, renovação, fatura e vínculo de plano não identificados nas rotas/migrations inspecionadas | Implementar cobrança recorrente e direitos de uso como um fluxo próprio |
| Pix do negócio cliente | Existe | Serve para vendas do tenant; não substitui billing da Pulso |
| Playbook | Publicação imutável existe em função interna; cliente apenas solicita mudança | Criar configuração estruturada, validação e publicação segura; um botão de “solicitar alteração” não entrega isso |
| WhatsApp | Número é associado a tenant; adaptadores recebem credencial global do processo | Provar autorização para múltiplos ativos e desenhar o ciclo de credenciais exigido pelo modelo escolhido |
| Consumo | Há controle econômico por sessão; quota mensal/medição por empresa não identificada | Não vender franquia ou ilimitado sem contabilização e regra de limite |
| Inbox, handoff, suporte e isolamento | Há implementação estrutural reutilizável | Verificar por testes/fluxo real no candidato, sem presumir segurança comprovada pela leitura |

Evidências conferidas: [criação interna de tenant](../../apps/api/src/app.ts#L392), [transação de criação com OWNER](../../packages/database/src/platform.ts#L141), [pedido de alteração de Playbook](../../apps/api/src/app.ts#L829), [publicação imutável](../../packages/database/src/sales.ts#L1208).

### A diferença entre vários tenants e várias autorizações Meta

O servidor instancia envio e outros adaptadores com um único META_WHATSAPP_ACCESS_TOKEN. Cada envio recebe um phoneNumberId, mas usa o token capturado na instância. A tabela whatsapp_integrations encontrada associa phone_number_id a tenant_id; ela não contém a credencial individual do cliente.

Isso **não prova que dois números ou duas WABAs não possam funcionar**: depende de o token utilizado estar autorizado para os ativos correspondentes. Porém, se cada cliente precisar de credencial independente, o caminho inspecionado não seleciona uma credencial pelo tenant.

Antes de abrir autoativação, executar uma prova com duas empresas externas autorizadas, incluindo recebimento, envio, mídia, revogação/desconexão e ausência de cruzamento de dados. Não supor que o sucesso do número controlado da Pulso representa esse cenário.

Fontes: [instanciação dos adaptadores](../../apps/api/src/server.ts#L43), [uso do token no envio](../../apps/api/src/sales/meta.ts#L18), [integrações por número](../../packages/database/migrations/0002_whatsapp_ingestion.sql#L1).

### Ordem técnica condicionada à validação comercial

Primeiro demonstrar o caminho de autorização de empresas externas e fechar o formato de configuração. Em seguida, unir cadastro/tenant/OWNER, assinatura, consumo e estados de ativação em entregas verificáveis. A suspensão administrativa existente e um futuro bloqueio por cobrança devem continuar com motivos distintos.

O backend e o painel existentes são pontos de partida. Não há justificativa nesta análise para reescrever o motor, criar um backend por empresa ou trocar runtime/modelo para resolver essas lacunas.

## 16. Pendências atuais e leitura correta do histórico

- #80 e #143 ainda representam o go-live do piloto/número real Robinson. O relato atual de desistência exige reconfirmar interesse antes de gastar mais com esse rollout.
- #235 registra advisory de dependência e bloqueio do audit; não foi resolvida ou revalidada nesta tarefa.
- #176 e #177 tratam validação reproduzível e fixtures; permanecem abertas.
- #166 e #178 já aparecem fechadas. Não recomendar novamente sua implementação apenas porque relatórios antigos as listavam como bloqueadores.
- #201/#202 e #226 documentam prontidão comercial anterior. A orientação antiga de não construir self-service fazia sentido para aquele piloto; não substitui a decisão atual sobre mudança de modelo.
- #137 ainda está aberta, mas revisão anterior relata guardas já existentes. Estado de issue isolado não prova bug atual; reconciliar com o comportamento antes de abrir trabalho.
- A main e relatórios possuem descrições de infraestrutura de datas diferentes. Há até uma frase de backend OCI marcado como “já não é verdade” no estado atual, em contraste com o runtime descrito no mesmo arquivo. Registrar a inconsistência, sem reabrir migração nem alterar documentação canônica nesta revisão.

Não é necessário fechar todos os tickets históricos para validar a nova oferta. É necessário resolver falhas que bloqueiam segurança, confiabilidade ou a jornada escolhida e provar o candidato atual antes de ativar clientes.

Fontes: [#80](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/80), [#143](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/143), [#235](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/235), [#176](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/176), [#177](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/177), [#226](https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/226).

## 17. Sequência proposta para o remanejamento

### Etapa A — escolher e testar a oferta

Escolher um perfil, uma dor, a demonstração e os limites do plano. Apresentar o mesmo pacote a um pequeno lote de potenciais clientes. Buscar compromisso pago ou contratação condicionada a uma entrega descrita.

Uma hipótese de experimento é obter de três a cinco clientes independentes interessados no mesmo pacote, sem desenvolver exceções. Esses números são um tamanho inicial de aprendizado, não prova estatística de mercado.

A validação não pode depender exclusivamente do Daniel. Se ele quiser voltar, poderá avaliar o pacote nas mesmas condições, sem se tornar pré-requisito para a evolução inteira.

### Etapa B — provar o processo repetível

Usar o produto existente com o mesmo modelo de configuração, o mesmo treinamento curto e checklist para cada conta. Registrar cada intervenção da equipe.

Quando ainda houver ajuda humana temporária, explicitar isso na oferta e estabelecer teto de esforço. Não vender autoativação pronta antes de ela existir. Não aceitar projeto particular para salvar o experimento.

### Etapa C — remover as intervenções mais frequentes

Priorizar fluxo de conta/empresa, informações estruturadas, publicação validada, canal Meta, assinatura e consumo. A análise técnica abaixo determina as dependências, especialmente autorização Meta por empresa.

Automatizar o caminho que se repetiu. Não construir primeiro um editor universal, dezenas de templates, integrações e um novo CRM.

### Etapa D — abrir aquisição pública e medir retenção

Depois de comprovar a jornada completa com empresas distintas, alinhar landing, demonstração, preço, elegibilidade, suporte e cancelamento. Abrir entrada por site/Instagram com limites e observar as primeiras renovações.

Não há cronograma confiável de implementação nesta pesquisa. Duração depende principalmente de revisão Meta, estado dos checks, mecanismo de credenciais e capacidade de configurar o conteúdo com segurança.

## 18. Critérios propostos para dizer “o produto está estruturado”

- Uma pessoa do público escolhido entende oferta e preço sem reunião.
- Consegue testar e preencher o necessário sem entrevista longa.
- O caminho comum não requer código, SSH, edição de env ou PR individual.
- Dois clientes com ativos Meta distintos operam corretamente.
- Existe teste de envio/recebimento e diagnóstico de conexão.
- Alterar informação permitida produz versão rastreável e validada.
- Assinatura, consumo, excedente e cancelamento são compreensíveis.
- Suporte mede horas por conta e problemas recorrentes.
- Primeira oportunidade útil pode ser observada no painel.
- Proteções de tenant, autorização, idempotência, pagamento e handoff continuam provadas.
- Recuperação operacional não exige que o Gate esteja online.
- Há renovação e uso repetido, não apenas entusiasmo pela demonstração.

Métricas de negócio propostas: visita → teste, teste → contratação, contratação → ativação, tempo até primeiro atendimento útil, percentual de ativações sem intervenção, minutos de onboarding/suporte por conta, custo variável, cancelamento e renovação.

Como meta experimental futura, pode-se observar se oito de dez novas contas elegíveis conseguem ativar sem intervenção. O alvo é provisório, deve incluir as falhas no denominador e separar espera externa da Meta de tempo gasto preenchendo o produto. Não é um resultado alcançado.

Métricas de segurança e qualidade seguem separadas de conversão. Um ganho comercial não compensa vazamento entre empresas, preço inventado, confirmação indevida de pagamento ou IA concorrendo com humano. [Métricas atuais](../product/PILOT-METRICS.md).

## 19. Documentos a revisar se a direção for aprovada

A proposta muda escopo estrutural: assinatura e self-service estavam expressamente excluídos. É necessário aprovar um novo recorte antes de transformar a pesquisa em spec/tickets.

Documentos envolvidos: PRODUCT-DECISIONS, PRODUCT-DEFINITION-GATE, WORKFLOW, contratos de Playbook/painel, métricas da jornada e oferta da landing. Preservar evidência do piloto, distinguindo decisões históricas das novas.

Não é necessário reescrever a arquitetura inteira, trocar modelo de IA, migrar provedores ou recuperar o Gate para decidir a oferta. Nenhuma dessas mudanças foi feita nesta tarefa.

## 20. Índice de evidências adicionais

### Chats relacionados lidos

- Retomar trabalho do ChatGPT Web.
- Validar sincronização e smoking.
- Continuar trabalho do Gatee.
- Trabalhar pelo Gate.
- Enviar mensagem no WhatsApp.
- Ajustar conversas e WABA.

Os chats servem como contexto datado. Mensagens antigas não são novas autorizações de deploy, merge, contato externo ou mudança de modelo.

### Documentos principais

Além das referências distribuídas no texto: [requisitos](../REQUISITOS.md), [piloto](../PILOT.md), [go-live](../GO-LIVE-CHECKLIST.md), [esqueleto](../product/BOT-SKELETON.md), [motor comercial](../product/SALES-ENGINE.md), [Close Engine](../product/CLOSE-ENGINE.md), [template comercial](../templates/PLAYBOOK-COMERCIAL.md), [Playbook Robinson](../clients/tapecaria-robinson-robinson/PLAYBOOK.md), [validação do proprietário](../clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md), [onboarding Meta do piloto](../engineering/META-WHATSAPP-ONBOARDING.md), [prontidão operacional](../engineering/OPERATIONS-READINESS.md).

O repositório Tapeçaria contém um site demonstrativo do projeto Tá no Mapa; não é outra versão do runtime Pulso. O contexto do Raquetada descreve inscrição assistida e integração particular com Letzplay, uma necessidade que exemplifica serviço especializado, não uma integração pronta do plano padrão.

### Registro da tarefa

Foi produzido somente este diagnóstico para discussão. Publicação em branch e PR de documentação não aprova a mudança de produto nem altera código funcional, Gate, infraestrutura ou regras canônicas.
