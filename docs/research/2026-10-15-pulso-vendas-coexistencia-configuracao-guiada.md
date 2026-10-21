# Pulso: vendedor consultivo configurado pelo cliente e WhatsApp compartilhado

Data: 15/10/2026, America/Sao_Paulo.

**Status: PROPOSTA PARA DISCUSSÃO.** Complementa o [diagnóstico inicial](2026-10-15-pulso-produto-padronizado-autoativacao.md) e incorpora o esclarecimento do proprietário: a Pulso deve continuar especializada em venda e na empresa do contratante. O processo de especialização deve ser guiado pelo produto e executado pelo próprio dono.

Não é uma spec aprovada nem autorização de implementação. Somente documentação é adicionada à branch de pesquisa; Gate, runtime, configuração e contratos canônicos permanecem como estavam.

## 1. Modelo de negócio recomendado

**Assinatura de um vendedor virtual consultivo para WhatsApp, configurado pelo próprio negócio, com controle humano e projetos especiais contratados separadamente.**

A personalização permanece no produto: catálogo, serviços, argumentos verdadeiros, regras de preço, condições autorizadas, prioridades comerciais, tom, perguntas e limites. O que sai da rotina da equipe Pulso é entrevistar, escrever e ajustar manualmente cada empresa.

O Motor fornece um método comum de venda: entender a necessidade, recomendar com fundamento, responder objeções, conduzir ao próximo passo e respeitar autorização humana. O dono fornece os fatos e escolhe as permissões.

A primeira oferta precisa ter um público delimitado. O mesmo motor pode futuramente atender vários segmentos; o lançamento deve comprovar uma jornada comercial repetível em um perfil inicial.

## 2. Como bot e pessoas podem atender no mesmo número

Há dois desenhos oficiais relevantes:

| Desenho | Onde o bot atende | Onde a equipe atende | Aplicação na Pulso |
| --- | --- | --- | --- |
| WhatsApp Business Platform com caixa de atendimento | Pela API | Painel web ou aplicativo da plataforma de atendimento | Adequado para equipe que aceita concentrar a operação no painel |
| WhatsApp Business App com Coexistence | Pela API | Aplicativo WhatsApp Business e/ou painel integrado | Candidato preferencial para pequeno negócio que deseja manter o aplicativo |

Uma empresa pode responder por atendentes humanos na mesma conversa em que existe automação. Isso não significa necessariamente que o atendente esteja no aplicativo nativo: pode estar na caixa de atendimento da plataforma. Sem inspecionar uma marca específica, não é possível afirmar qual desenho ela usa.

A documentação do respond.io descreve sua integração Coexistence com o mesmo número e continuidade do Business App; documenta também condições de elegibilidade, limitações de sincronização e dispositivos. [Documentação oficial do respond.io](https://respond.io/help/whatsapp/whatsapp-coexistence).

A 360dialog documenta mensagens enviadas pela API aparecendo no aplicativo, e mensagens enviadas pelo aplicativo notificadas à integração. Essa é a base para manter a operação coordenada. [Documentação de Coexistence](https://docs.360dialog.com/docs/resources/phone-numbers/coexistence).

**Recomendação:** oferecer Coexistence para contas elegíveis depois de sua implementação e validação. Manter a alternativa de API com painel quando adequada e aceita pelo cliente. Não converter ou migrar um número silenciosamente quando a elegibilidade falhar.

O número deve permanecer sob propriedade e autorização da empresa. A Pulse recebe as permissões necessárias para operar a integração. A contratação deve prever pausa, desconexão, encerramento e acesso aos dados que o produto disponibilizar.

## 3. O ponto decisivo: quem controla cada conversa

Coexistence permite dois acessos. O produto ainda precisa decidir quem pode responder em cada atendimento.

Fluxo proposto:

1. IA atende uma conversa autorizada.
2. Dono seleciona **Assumir conversa**.
3. A Pulso bloqueia novas respostas da IA naquela conversa e cancela respostas ainda pendentes quando possível.
4. Dono atende, pelo painel ou por dispositivo do aplicativo cujo fluxo foi validado.
5. Histórico e contexto permanecem visíveis conforme a sincronização suportada.
6. Dono seleciona **Devolver para a Pulse** quando encerrar sua intervenção.

Outros clientes podem continuar com a IA. Assumir uma conversa não precisa parar a empresa inteira. Também deve haver pausa geral do bot.

### Quando o dono responde diretamente pelo aplicativo

Os eventos smb_message_echoes permitem receber mensagens enviadas pela empresa pelo WhatsApp Business. **Proposta de comportamento:** ao processar esse evento válido, registrar a mensagem humana e suspender respostas automáticas subsequentes naquela conversa.

Esse comportamento é uma implementação da Pulso; não é uma pausa de IA concedida automaticamente pela Meta. Eventos podem chegar depois de uma resposta já iniciada. Detectar uma mensagem humana não equivale a reservar a conversa antes de o humano digitar.

Por isso, **Assumir antes de responder é o caminho mais controlável**. Mensagem diretamente pelo aplicativo deve ser uma defesa adicional e uma conveniência nos dispositivos homologados. Se a observação de eventos estiver degradada, a Pulso precisa sinalizar isso e oferecer pausa explícita.

Fonte do evento: [webhooks Coexistence da 360dialog](https://docs.360dialog.com/partner/onboarding/whatsapp-coexistence/coexistence-webhooks).

### Limites que afetam a promessa comercial

Não prometer sincronização perfeita de todos os tipos de mensagem, clientes vinculados e histórico. Os fornecedores consultados documentam diferenças de suporte e dispositivos que não geram os mesmos eventos, inclusive restrições de WhatsApp para Windows.

Não presumir que conectar Coexistence importa todo o histórico. A importação depende do caminho, consentimento, recursos da integração e implementação da Pulso. Histórico disponível no aplicativo e histórico importado na plataforma são coisas distintas.

A proposta inclui uma lista curta de dispositivos/canais de operação validados e uma checagem de compatibilidade antes da ativação. Recursos dependentes do provedor devem ser conferidos novamente na implementação.

### Retorno automático existente

O projeto atual registra retorno da IA após 15 minutos sem resposta humana em determinados takeovers manuais. Esse comportamento foi escolhido para o piloto anterior.

Para WhatsApp compartilhado, **proponho como padrão devolver explicitamente**, com lembrete opcional de conversa parada. Um retorno por inatividade só deveria existir como opção clara e validada. Isso muda uma regra atual e exige aprovação antes de implementação.

Fontes internas: [estado atual](../CURRENT-STATE.md), [contrato do painel](../product/ADMIN-PANEL.md).

## 4. O que foi confirmado no código atual

Snapshot de produto: 2667a53d67664a8ee8cb403d90a0e83d71065fd8.

- Existem estados AI_ACTIVE/HUMAN_ACTIVE e ações de assumir/devolver pelo painel.
- O parser de entrada inspecionado processa mensagens quando change.field é messages.
- O parser de status também trata o campo messages.
- Não foi identificado processamento dos eventos específicos smb_message_echoes nesse parser.
- Não foi identificado onboarding Embedded Signup/Coexistence no fluxo atual.
- Publicação do Playbook e criação de tenant continuam ligadas à operação interna.

Portanto, **atendimento humano pelo painel é uma base existente; atendimento sincronizado pelo Business App com Coexistence ainda é uma capacidade proposta**.

Fonte direta: [parser de webhook, linha 104](../../apps/api/src/whatsapp/webhook.ts#L104). As demais lacunas de cadastro, assinatura, autorização por empresa e consumo estão no diagnóstico inicial.

Esta é análise estática. Não houve ligação de número, chamada Meta autenticada, teste de dispositivos ou smoke de produção nesta tarefa.

## 5. Três caminhos de especialização pelo próprio cliente

Todos devem gerar o mesmo conjunto de informações estruturadas e versionadas da empresa. O dono não precisa saber escrever instruções de IA.

| Caminho | Experiência do dono | O que a Pulso produz |
| --- | --- | --- |
| **Configuração guiada** | Responde perguntas curtas, escolhe opções e preenche preços/regras | Manual comercial com campos controlados |
| **Importação com confirmação** | Informa site ou envia catálogo/documento; revisa os itens extraídos | Rascunho com fonte, lacunas e confirmação |
| **Entrevista com o assistente** | Conversa sobre como vende; recebe perguntas apenas sobre o que falta | Os mesmos campos, apresentados para aprovação |

**Recomendação:** configuração guiada como caminho obrigatório mínimo; importação como acelerador. Entrevista conversacional pode ser acrescentada depois se reduzir o abandono observado. Não construir três experiências completas antes de comprovar a primeira.

Importar um Instagram como fonte não é uma capacidade automaticamente garantida. Redes sociais podem ser usadas para aquisição; conteúdo comercial deve entrar por caminhos suportados e confirmados pelo proprietário.

### Exemplo de perguntas da configuração

- O que sua empresa vende e o que não vende?
- Para qual necessidade cada produto ou serviço serve?
- Quais diferenças justificam recomendar uma opção em vez de outra?
- O preço é fixo, calculado por regra aprovada ou precisa de orçamento?
- Que informações são necessárias para avançar?
- Qual o próximo passo comercial permitido?
- Que condições de pagamento são válidas?
- O bot pode dar desconto? Se sim, sob qual regra objetiva?
- O que exige uma pessoa?
- Quando a equipe atende?

O formulário muda conforme o modo de venda escolhido. Um serviço sob orçamento não precisa preencher uma tabela fictícia de preços. Uma loja com preço fixo não precisa passar por entrevista artesanal de materiais.

## 6. Manual comercial da empresa

O cliente deve enxergar e poder corrigir um resumo simples:

| Parte | Exemplos de conteúdo |
| --- | --- |
| Identidade | Nome, região, canais e horários |
| Oferta | Produtos, serviços, exclusões e público |
| Recomendação | Necessidades atendidas, diferenças reais e compatibilidade |
| Preço | Tabela aprovada ou necessidade de orçamento |
| Condições | Pagamentos, entrega, prazos autorizados e limites |
| Objeções | Respostas verdadeiras para preço, comparação e confiança |
| Conversão | Solicitar orçamento, encaminhar compra ou realizar ação integrada |
| Autoridade | Pode informar; pode executar com regra; precisa de humano |
| Handoff | Quem recebe, em quais situações e como retoma |
| Fontes | Origem, aprovação, versão e validade da informação |

**Informação comercial e permissão de execução precisam ser separadas.** Um catálogo afirmar que existe parcelamento não concede à IA autoridade para inventar juros ou aprovar uma condição fora da regra.

Um exemplo de conversa escrito pelo dono pode ajudar a definir tom e resposta, mas não deve modificar automaticamente políticas financeiras. Uma concessão feita em uma venda não vira desconto permanente para todas as vendas.

## 7. Como os dados viram conhecimento utilizável

Processo proposto:

1. Receber informação e identificar a fonte.
2. Extrair candidatos a fatos.
3. Mostrar conflitos, campos ausentes e dados variáveis.
4. Dono confirma, corrige ou descarta.
5. Rodar validações determinísticas e cenários críticos.
6. Publicar versão identificada e imutável.
7. Usar apenas fatos aprovados e vigentes.
8. Atualização cria nova versão; não altera silenciosamente a versão anterior.

Preço ausente significa preço não informado, não autorização para estimar. Não existe uma porcentagem genérica de “confiança da IA” que substitua fonte autorizada para condição comercial.

Estoque, horário livre, entrega e confirmação financeira precisam de informação atual do sistema responsável ou decisão humana. Um PDF pode explicar o produto; não comprova que ele ainda está disponível.

A Manychat oferece fontes e revisão da extração em AI Knowledge. Seus recursos AI Knowledge/AI Goals citados aqui têm escopo de Instagram; são referência de experiência de configuração, não prova de integração WhatsApp da Pulso. [AI Knowledge](https://help.manychat.com/hc/en-us/articles/25626595060124-Manychat-AI-Knowledge), [AI Goals](https://help.manychat.com/hc/en-us/articles/23096273858716-Manychat-AI-Goals).

## 8. Jornada completa de aquisição e ativação

Exemplo de uma conta elegível:

| Etapa | O que o cliente vê | O que o produto precisa garantir |
| --- | --- | --- |
| Instagram ou site | Demonstração de um vendedor do seu perfil | Exemplo compatível com o que é vendido |
| Oferta | Plano, limites e para quem serve | Sem prometer integração ou automação inexistente |
| Conta | Cadastro e acesso ao seu espaço | Identidade e isolamento de empresa |
| Modelo comercial | Preço fixo ou venda sob orçamento | Caminho adequado e perguntas mínimas |
| Informações | Formulário e importação opcional | Fontes, confirmação e lacunas visíveis |
| Teste | Conversa simulada com seu próprio vendedor | Simulação isolada, sem envio/pedido/cobrança real |
| Compatibilidade | Checagem do WhatsApp e da conta | Exibir elegibilidade e alternativas aceitas |
| Conexão | Fluxo autorizado da Meta; QR quando exigido pelo caminho oficial | Associação correta de número, empresa e credencial |
| Contratação | Assinatura com início do período claramente informado | Cobrança e estado de ativação coerentes |
| Verificação real | Mensagem de teste e tomada humana | Recebimento, entrega e pausa comprovados |
| Ativação | Escolher quais conversas a IA pode atender | Política de entrada, pausa e limites |
| Operação | Vendas, pendências, consumo e edição das informações | Resultado observável e suporte às falhas |

A posição do checkout pode variar. **Sugestão de regra comercial:** demonstrar antes de cobrar, checar compatibilidade antes de compromisso definitivo e iniciar o período pago de serviço quando a ativação acordada for concluída. Cobrança ou reserva anterior exige explicação clara de ativação pendente e cancelamento.

A pessoa ainda precisa autorizar seus ativos e confirmar os fatos da empresa. Automatizar o processo significa tornar esses passos claros e curtos, não eliminar decisões que pertencem ao dono.

O onboarding oficial de Coexistence usa Embedded Signup e pode exigir ações no Business App. Elegibilidade não é garantida para qualquer número. [Onboarding oficial da 360dialog](https://docs.360dialog.com/docs/hub/embedded-signup/coexistence-onboarding).

O Instagram inicia a descoberta, demonstração e contratação; atendimento nativo em Instagram DM é uma extensão independente e não condição para vender a primeira versão WhatsApp.

## 9. Três exemplos de funcionamento comercial

São cenários hipotéticos para explicar a oferta, não funções integralmente disponíveis hoje.

### A. Loja com catálogo e preços definidos

Dona importa catálogo, confirma os dados e define as condições de pagamento. Consumidor descreve necessidade; a Pulse pergunta o mínimo, compara opções aprovadas, recomenda e conduz ao próximo passo autorizado.

Se houver integração de compra, o sistema cria o pedido e recebe a confirmação correspondente. Se existir somente link de compra, a Pulse pode encaminhá-lo; isso não prova que a compra foi concluída.

Sem estoque atual integrado ou atualizado por fonte autorizada, o bot solicita confirmação de disponibilidade. Não inventa a existência do item.

### B. Tapeçaria ou serviço sob orçamento

Dono informa serviços, materiais permitidos, diferenças, fotos necessárias e quem aprova. A Pulse entende o pedido, orienta com fatos, reúne dados e solicita valor.

Dono aprova o orçamento no painel. A Pulse apresenta a proposta, trata objeções com argumentos aprovados e conduz o próximo passo permitido. Esse caminho preserva venda consultiva e usa capacidades próximas ao motor existente.

“Não tenho preço automático” não significa “a venda falhou”. O critério é solicitar a decisão corretamente e retomar o atendimento com o contexto certo.

### C. Delivery

O vendedor pode sugerir itens, perguntar endereço e montar uma intenção de pedido com cardápio aprovado. Para confirmar estoque, taxa variável, prazo ou entrada na cozinha, precisa de regras confiáveis e integração com o processo responsável.

Sem integração, a confirmação deve ser do estabelecimento e ser descrita assim na oferta. Confirmar por texto um pedido que nunca chegou à cozinha é uma falha comercial, mesmo se a conversa parecer boa.

Por isso, delivery serve como exemplo de bot e humano na mesma conversa, mas não deveria ser escolhido apenas porque há muitos exemplos visíveis. Sua operação pode exigir integrações que não são parte do primeiro pacote.

O guia de vendas automotivas do respond.io distingue uso de catálogo e consulta atual por API; é uma referência da separação entre conversar e executar uma ação comercial. [Guia oficial](https://respond.io/help/ai-agent-guides/how-to-use-ai-agents-for-automotive-sales).

## 10. Confiabilidade: o que fazer quando algo não está pronto

A proposta não é prometer ausência de falhas. É controlar o que pode ser executado, detectar problemas e preservar o atendimento.

| Situação | Comportamento proposto |
| --- | --- |
| Informação comercial ausente ou contraditória | Pedir dado necessário ou encaminhar com contexto |
| Cliente solicita humano | Transferir e pausar IA na conversa |
| Dono assume | Bloquear novas respostas automáticas daquela conversa |
| Mensagem pelo app é detectada | Registrar intervenção e pausar; tratar atrasos e corridas |
| Fonte dinâmica indisponível | Não confirmar estoque, agenda ou pedido sem resultado |
| Envio Meta falha | Mostrar falha; não apresentar como entregue |
| Resultado de envio é incerto | Evitar repetição automática que gere duplicidade |
| IA está indisponível | Acionar contingência e responsável quando a infraestrutura permitir; evitar silêncio sem diagnóstico |
| Pulso está indisponível | Atendimento pode continuar pelo Business App se ele e a Meta estiverem disponíveis; retomada exige reconciliar eventos e controle |
| Pagamento ainda não confirmado | Não declarar venda paga nem liberar ato dependente de pagamento |
| Mudança de preço | Publicar versão válida; revalidar contexto/orçamento afetado |

Na retomada após uma indisponibilidade, não executar automaticamente uma fila antiga como se o dono não tivesse atendido durante o intervalo. É necessário sincronizar, verificar mensagens já tratadas e reavaliar quem controla a conversa.

A contingência via aplicativo reduz dependência da plataforma, mas não elimina falhas do próprio WhatsApp, conectividade, conta ou dispositivo. Não é garantia de disponibilidade contínua.

A política oficial exige caminho claro de escalonamento e estabelece a janela de atendimento de 24 horas e templates fora dela. Coexistence não remove essas regras das mensagens da API. [Política oficial](https://whatsappbusiness.com/policy/).

## 11. Central de testes proposta

O dono deve testar antes de colocar o vendedor no número real. A Pulso oferece exemplos e mostra em qual informação a resposta se baseou.

Cenários mínimos sugeridos:

- saudação e descoberta;
- recomendação entre opções reais;
- objeção de preço;
- desconto fora da autorização;
- informação ausente;
- preço ou documento conflitante;
- mudança de escopo;
- pedido de humano;
- tomada de conversa pelo dono;
- pagamento sem confirmação;
- falha de consulta dinâmica, quando houver integração.

O dono pode marcar resposta aprovada, corrigir informação ou determinar encaminhamento. Preferência de tom pode ser ajustável; proteções de segurança e autorização não podem ser desligadas por aprovação de exemplo.

O simulador não substitui teste real de webhook, dispositivos, envio, pedido ou pagamento. Primeiro fazer testes sem efeito externo; depois executar a validação técnica autorizada do caminho real.

O respond.io documenta simulador, fontes usadas e registros de ações, incluindo limites em relação aos fluxos reais. [Testes de agentes](https://respond.io/help/ai-agents/how-to-test-ai-agents).

## 12. Opções de acesso ao canal para a Pulso

| Caminho | Benefício possível | O que precisa ser avaliado |
| --- | --- | --- |
| Integração direta com a Meta | Controle do fluxo e dos ativos da integração | Aprovações, elegibilidade, manutenção, credenciais e suporte |
| Provedor que suporte oficialmente Embedded Signup e Coexistence | Reutilizar onboarding e operação do canal | Custos, contrato, recursos efetivos, eventos e encerramento |
| API com atendimento centralizado no painel | Coordenação humana mais concentrada | Cliente aceitar a operação pelo painel e efeitos sobre o aplicativo atual |

A 360dialog é uma referência documentada de provedor com esse caminho; não foi contratada nem escolhida. Não estimar economia de tempo ou preço sem prova e cotação atuais.

A Pulse deve continuar proprietária de seu produto: método de venda, configuração, conhecimento, autorização, avaliações e experiência do cliente. Uma contratação de transporte de mensagens não resolve sozinha esses itens.

## 13. Oferta e responsabilidades

**Plano padrão candidato:** vendedor consultivo, um número, informações configuradas pelo cliente, painel, controle humano e limites claros de uso. O pacote começa com um modo de venda e um perfil de negócio.

**Serviço separado:** integração não existente, cálculo comercial particular, migração excepcional, implantação especial e consultoria de conteúdo. O trabalho particular começa com compromisso comercial.

Responsabilidades:

- **Pulso:** disponibilizar o produto, controles, diagnóstico, limites e suporte contratado.
- **Dono:** confirmar informações, manter regras atualizadas, autorizar ativos e decidir exceções de sua empresa.
- **Meta/provedores:** operar seus serviços sob termos e limitações próprios.
- **IA:** propor respostas e ações dentro das permissões; não assumir autoridade financeira ou operacional.

A assinatura da Pulse e os pagamentos que o lojista recebe de consumidores continuam fluxos distintos. Custos variáveis e limites de IA/mensagens/mídia precisam de medição antes de definir franquia lucrativa.

A política de entrada também precisa ser explícita: não pressupor que toda conversa antiga ou toda mensagem pessoal daquele número deva receber uma intervenção comercial. O onboarding deve deixar claro quais conversas o produto atende.

## 14. Sequência para transformar a proposta em produto

1. Escolher um perfil e um modo inicial de venda, preservando o Motor existente.
2. Provar canal e controle com duas empresas autorizadas: ligação de número, credenciais, app/painel, eventos e ausência de interferência.
3. Definir o formulário mínimo e a versão do manual comercial que ele gera.
4. Unir configuração, validação, simulação, publicação e pausa em uma jornada curta.
5. Implementar cadastro/empresa/OWNER, assinatura e consumo como partes dessa mesma jornada.
6. Validar com clientes pagando pelo mesmo pacote, sem desenvolvimento particular para cada um.
7. Medir ativação sem ajuda, tempo de configuração, minutos de suporte, qualidade comercial, custo e renovação.
8. Expandir modelos e integrações conforme evidência de uso e disposição de pagar.

Para o primeiro lançamento, a prioridade técnica de Coexistence é condicionada ao compromisso comercial de manter o Business App. Se esse compromisso for central à oferta escolhida, precisa ser provado antes de vendê-lo.

A aprovação anterior do MVP não inclui self-service, billing e Coexistence como dependências. Esta proposta requer uma nova decisão de escopo antes de spec e implementação. Não reabrir arquitetura inteira nem trocar modelo de IA para resolver configuração e controle do canal.

## 15. Evidência, hipótese e limites desta nota

**Evidência atual:** existem desenhos documentados de atendimento com humano e bot, Coexistence e eventos do aplicativo; ferramentas comerciais documentam fontes de conhecimento, agentes de vendas e testes; o parser atual da Pulso não trata os eventos específicos citados.

**Proposta:** usar esses recursos para uma assinatura de vendedor configurado pelo dono, com manual comercial estruturado, revisão de fatos, testes e controle humano.

**Ainda não comprovado:** aprovação/elegibilidade dos ativos da Pulso e de cada cliente, comportamento em dispositivos, preço de provedor, custo real por conta, taxa de conversão, tempo de ativação e eficácia do vendedor no público escolhido.

As páginas técnicas da Meta consultadas retornaram HTTP 429. Os detalhes de Coexistence foram conferidos na documentação primária dos fornecedores que oferecem a integração; não foram tratados como aprovação da Meta para a Pulso. As fontes foram consultadas em 15/10/2026 e podem mudar.

A pesquisa não acionou contas ou números, não enviou mensagens e não executou testes de produção. O Gate segue fora do escopo de alterações, conforme autorização do proprietário para usar os acessos disponíveis nesta revisão.
