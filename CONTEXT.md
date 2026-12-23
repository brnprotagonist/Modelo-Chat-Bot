# Glossário do domínio — Pulso

## Pulso

Produto de vendedor virtual comercial para WhatsApp. O nome histórico do repositório é Modelo Chat Bot.

## Motor

Comportamento comercial reutilizável compartilhado por todas as empresas. Não contém fatos específicos de um cliente.

## Tenant / Empresa

Negócio isolado dentro da plataforma. Dados, conhecimento, usuários, contatos e ações de um tenant nunca podem atravessar para outro.

## Perfil da empresa

Área da empresa que substitui Configurações no painel. Reúne os dados da empresa e as abas Dados, WhatsApp, Integrações, Produtos e serviços, Meu Assistente, Pagamento, Equipe, Privacidade e Assinatura.

## Integrações

Aba do Perfil da empresa onde o dono conecta serviços externos. Nesta atualização, só o Google Agenda: a IA consulta horários livres e cria reservas na agenda principal do dono; ele recebe as notificações no celular pelo app do Google Agenda.

A conexão exige o consentimento Google e pode ser desconectada pelo painel. O token fica cifrado no servidor e nunca chega ao navegador. As configurações da agenda, como duração por serviço, capacidade e horário de funcionamento, só aparecem depois da conexão.

No painel, a capacidade aparece como "Clientes por horário": um horário é ocupado por uma reserva (um cliente), venham 1 ou 30 pessoas com ele; o número de pessoas de uma turma ou grupo fica só na conversa.

## Reserva provisória

Reserva `AGUARDANDO_PIX` de um serviço da agenda que bloqueia a vaga até o limite de capacidade e expira se o Pix não for confirmado no prazo.

## Proprietário

Pessoa que detém a autoridade principal sobre o tenant. No piloto da Robinson & Robinson, é o usuário administrativo inicial.

## Integrante

Pessoa adicionada à equipe do tenant. Só executa ações sensíveis quando possui a permissão correspondente.

## ADM

Proprietário ou integrante autorizado a executar uma ação administrativa/comercial específica. `ADM` não significa acesso irrestrito.

## Operador Pulso

Pessoa da equipe interna da Pulso responsável por operações da plataforma que não pertencem às permissões do tenant, como publicar uma nova versão validada de Playbook no primeiro MVP.

## Membership

Vínculo entre uma identidade autenticada e um tenant. É por esse vínculo que o sistema resolve papel e permissões válidas.

## Cadastro público

Entrada self-service de uma empresa nova. A pessoa cria a conta, confirma o e-mail com um Código de verificação e informa o nome da empresa. Quem cria a conta vira o Proprietário da empresa.

## Código de verificação

Código de 6 dígitos que confirma o e-mail de uma conta. Vale por 15 minutos e pode ser reenviado. O código de redefinir senha usa o mesmo formato e a mesma tela de digitação.

## Minha conta

Tela do menu do perfil onde a pessoa troca o próprio nome e a própria senha. A troca de senha pede a senha atual e encerra as outras sessões. O e-mail aparece só para leitura.

## Hoje

Página inicial do painel. Mostra as métricas do período, o filtro `Hoje`, `7 dias` e `30 dias` e a lista `O que precisa de você agora`. Métrica sem dado aparece como `Sem dado`; o painel não inventa número.

## Atendimento

Item do menu que reúne as abas `Conversas` e `Pendências`. A Conversa é o histórico do contato. O painel não envia mensagem livre: o dono responde pelo app do WhatsApp Business.

## Pendência

Na aba `Pendências` do Atendimento: trabalho que depende de uma pessoa, como orçamento sem valor, pagamento para confirmar ou pedido de atendimento humano. Cada linha abre a Conversa certa. Marcar como lida não resolve a Pendência acionável.

## Tour guiado

Destaques curtos na primeira visita de cada tela, com `Pular`, `Próximo` e `Concluir`. O menu da conta tem `Rever o tour`. O estado fica no backend, por usuário. As animações respeitam `prefers-reduced-motion`.

## Estudo do site

Leitura das páginas públicas do site da empresa dentro do Meu Assistente. O rascunho recebe os campos com a marca `Vindo do site`. Preços e prazos do site ficam como `Confirme este preço` até o dono aprovar.

## Convite de acesso

Convite por e-mail para entrar numa empresa existente. Fica amarrado ao endereço convidado: a pessoa cria a conta com esse e-mail, confirma o Código de verificação e aceita o convite. Reenviar o convite invalida o token anterior.

## Primeiros passos

Lista fixa no menu lateral (no celular, um cartão em Hoje) que coloca uma empresa nova em operação. A ordem é: Explicar o negócio, Testar a IA com 3 perguntas, Publicar o assistente, Conectar o WhatsApp, Ligar a IA e Primeira conversa real. Com cobrança ligada, o passo Conectar o WhatsApp vira Assinar e conectar.

Cada passo abre a página real do painel, e o progresso é derivado dos fatos do banco, nunca de um estado de tour. Ao voltar ao painel, a empresa retoma o passo em que parou. Conectar o WhatsApp nunca liga a IA. A lista some quando tudo termina e pode ser reaberta pelo menu da conta.

## Reserva de contas Kapso

Conjunto de contas Kapso criadas pelo `PLATFORM_ADMIN` no painel de administração. Cada conta tem a própria chave de API, cadastrada por ele.

Quando uma empresa conecta o WhatsApp, a Pulso vincula a ela uma conta Disponível. A reserva aceita contas gratuitas e chaves de projetos pagos.

O cliente nunca vê a palavra "Kapso" na interface.

## Conta Kapso

Conta da Kapso que a Pulso usa como ponte de coexistência até a Meta aprovar a Pulso como Tech Provider. Tem dois estados: Disponível, livre na reserva, e Em uso, vinculada a uma empresa.

## Assinatura

Plano mensal único da empresa, cobrado pela Stripe. Tem quatro estados:

- ativa: o pagamento do ciclo está em dia;
- pendente: o pagamento do ciclo está em aberto, dentro da tolerância de 5 dias;
- pausada: o atraso passou de 5 dias, a IA está pausada e o WhatsApp continua conectado;
- cancelada: o dono pediu o cancelamento, que vale até o fim do mês pago, ou o atraso chegou a 30 dias. A Conta Kapso volta para a reserva.

O preço é R$ 197,00 por mês.

## Teste grátis

Empresa criada pelo cadastro público (cadastro self-service) tem 7 dias de teste grátis a partir da primeira vez que liga a IA. Durante o teste, conectar o WhatsApp e ligar a IA não exigem assinatura. Depois do teste, sem assinatura válida, a IA pausa e o WhatsApp continua conectado.

O teste não reinicia: desligar e religar a IA mantém a mesma data de início. Empresas fora do cadastro, como piloto e convite, não têm teste grátis.

O pagamento fica atrás de `BILLING_ENABLED`. Desligado, a leitura da assinatura funciona, mas criar cobrança e cancelar respondem `billing_disabled`.

## Contato

Pessoa que se comunica com uma empresa. O contato tem uma Etapa e pode receber Etiquetas. Ele conversa com a empresa quantas vezes quiser ao longo do tempo.

## Etapa

Posição do contato no funil fixo do sistema. Todo contato tem exatamente uma Etapa. A Etapa é um dado do contato, não da conversa, e a empresa não cria Etapa.

O funil tem sete Etapas de percurso e uma fora dele.

| Etapa                | Significado                                                                   |
| -------------------- | ----------------------------------------------------------------------------- |
| Novo                 | O contato ainda não recebeu atendimento.                                      |
| Em atendimento       | A IA ou uma pessoa conversa com o contato e ainda não há orçamento em jogo.   |
| Aguardando orçamento | O cliente pediu um orçamento que depende de um valor definido por uma pessoa. |
| Orçamento enviado    | O orçamento foi enviado ao cliente e ele ainda não respondeu.                 |
| Aguardando pagamento | O cliente aceitou o orçamento e o pagamento ainda não foi feito.              |
| Comprovante enviado  | O cliente enviou um comprovante que depende de verificação humana.            |
| Comprou              | O pagamento foi confirmado pelo botão **Confirmar pagamento**.                |
| Sem interesse        | O cliente recusou a compra.                                                   |

Nenhuma Etapa silencia a IA. Um contato em _Comprou_ que volta com outra necessidade é atendido de novo.

A IA move a Etapa sozinha entre as Etapas de percurso. Ela pode marcar _Sem interesse_ e nunca marca _Comprou_.

_Comprou_ só acontece pelo botão **Confirmar pagamento** do card do CRM. Comprovante sozinho não leva o contato a _Comprou_.

_Sem interesse_ é reversível. Quando o cliente volta com interesse, a Etapa passa a _Em atendimento_.

## Etiqueta

Classificação que a empresa cria para agrupar contatos além da Etapa, como origem, tipo de serviço ou prioridade. A Etiqueta não substitui a Etapa nem autoriza preço, desconto ou condição.

## Cliente

Relação comercial de um contato com um tenant depois que o contato chega a _Comprou_. Não é sinônimo de contato. O mesmo contato pode comprar de novo sem perder o histórico.

## Conversa

Canal/histórico de mensagens entre contato e empresa. O estado de controle da conversa é separado da Etapa do contato.

## Coexistência

Uso simultâneo do app WhatsApp Business pelo dono e da Cloud API pela Pulso no mesmo número. Permite que uma mensagem do dono pelo app conte como ação humana naquela conversa. Entra pela Kapso como ponte até a Meta aprovar a Pulso como Tech Provider. O caminho direto da Meta tem o PR #282 como referência.

## Sessão de atendimento

Trecho contínuo de interação dentro de uma Conversa. Uma sessão pode terminar por inatividade e ser retomada depois sem encerrar a Conversa, apagar o contexto ou mudar a Etapa.

## Temperatura

Qualificação dinâmica do contato como `FRIO`, `MORNO` ou `QUENTE`, sempre acompanhada de sinais, motivo e próxima ação recomendada. Não existe score 0–100 no MVP.

## Next Best Action

Próxima ação comercial recomendada para o contato com base no contexto atual e nas regras do Playbook.

## Playbook Comercial

Conjunto versionado de conhecimento, regras, limites, linguagem e operação específicos de um tenant. Especializa o Motor sem criar código por cliente.

## Fonte de conhecimento

Origem aprovada que sustenta fatos usados pelo bot. Possui tenant, origem, versão/status e validade.

## Context Pack

Recorte do conhecimento e da memória relevante para decidir uma rodada de conversa sem carregar informação desnecessária.

## Solicitação de Orçamento

Pendência ligada a um contato quando o preço exige decisão humana. Guarda contexto fornecido, status e histórico de aprovação.

## Orçamento

Valor e condições autorizados para um escopo específico. Pode ser estimativa ou valor final conforme o Playbook. Nunca é reutilizado automaticamente depois de vencimento ou mudança relevante de escopo.

A IA pode repetir o valor de um orçamento enviado pelo painel. Depois da coexistência, ela também pode repetir um preço que o dono escreveu no app naquela conversa. Ela nunca cria um valor novo.

## Solicitação de Verificação de Pagamento

Pendência criada quando existe comprovante ou alegação de pagamento que precisa ser validada por fonte autorizada.

## `AI_ACTIVE`

Estado em que a IA controla a conversa e pode responder, desde que todas as demais regras permitam. Nenhuma Etapa impede esse estado.

## `HUMAN_ACTIVE`

Estado em que uma pessoa controla a conversa e a IA não responde. Existe em dois casos: a janela de 15 minutos depois da última mensagem ou ação humana (painel ou app do WhatsApp) e o **Assumir conversa** explícito de um integrante, que dura até **Devolver para a IA**. Pendência aberta, por si só, não cria esse estado. A pessoa age pelos cards do CRM.

## Handoff

Transferência de um assunto da IA para uma pessoa. Só o assunto em espera fica com o dono; a IA nunca decide nem promete esse assunto e continua atendendo o resto da conversa (dúvidas, catálogo, horários e reserva). Depois de uma mensagem humana (painel ou app do WhatsApp), a IA fica 15 minutos calada; um **Assumir conversa** explícito no painel dura até **Devolver para a IA**. Quando o cliente cobra apenas o assunto em espera, a IA responde no máximo uma vez a cada 30 minutos com a mensagem fixa do assunto. Sem ação humana, o dono recebe um lembrete a cada 30 minutos. Handoff não é sinônimo de _Sem interesse_.

A IA só leva um assunto ao dono por sete motivos fechados: pedido para falar com uma pessoa; condição fora da política comercial; reclamação, reembolso ou ameaça de cancelar; remarcar ou cancelar depois de pago; comprovante para conferir; orçamento de algo que o catálogo não cobre; e pergunta que a IA não sabe responder. Cada motivo tem uma mensagem fixa ao cliente e a Pendência própria; na pergunta que a IA não sabe responder, a resposta da IA que passa nas travas de conteúdo sai no lugar da mensagem fixa. Handoff proposto por qualquer outro motivo vira uma resposta de venda, sem Pendência.

A Pendência **Pergunta sem resposta** é leve: avisa o dono e não cala a IA, que continua a venda na próxima mensagem do cliente. Ela também nasce quando a resposta da IA diz que a equipe vai confirmar um agendamento, mesmo sem Handoff. Nenhuma Pendência aberta cala a IA: o assunto dela entra em `open_pendencies` do Context Pack e a IA responde o resto. A frase "Avisei a equipe, alguém vai te responder por aqui." não é enviada a cliente.

A Pendência de conhecimento `KNOWLEDGE_CONFLICT` continua bloqueante. Ela é resolvida pela resposta do dono pelo app depois da coexistência. O dono também pode resolvê-la no aviso de cliente esperando do painel, com **Devolver para a IA**: a IA volta na hora e responde a última mensagem que ficou sem resposta. Orçamento, pagamento e condição fora da política abertos continuam com as próprias ações; eles não bloqueiam a devolução e continuam abertos, porque devolver não define valor, não confirma dinheiro nem decide a condição.

O envio incerto de um orçamento aprovado (`QUOTE_SEND_UNCERTAIN`) é a exceção: ele bloqueia **Devolver para a IA** até o dono conferir a entrega, com **Chegou para o cliente** (apresenta a versão aprovada, sem reenviar) ou **Não chegou, reenviar** (reenvia a mesma versão aprovada uma vez); resolvido, a devolução volta a funcionar.

## Pendência acionável

Situação que bloqueia o avanço do cliente porque depende de uma ação humana, como orçamento, pagamento, pedido de humano, garantia/conflito ou knowledge gap bloqueante.

## Pendência resolvida

Pendência acionável encerrada por uma ação humana autorizada, como o orçamento enviado pelo card, o pagamento confirmado, a mensagem de _Pagamento não identificado_ enviada ou uma mensagem do dono pelo app depois da coexistência. Um bloqueio operacional da própria IA também pode ser encerrado pelo sistema quando deixa de valer, como o retry bloqueado depois que a resposta saiu; esse fechamento não é ação humana e não inicia os 15 minutos de silêncio. Enquanto a pendência não for resolvida, o assunto continua com o dono; a IA não cala por isso e segue atendendo o resto.

## Core Eval

Cenário de teste que valida regras globais do Motor.

## Client Eval

Cenário de teste que valida se o Motor especializado respeita o Playbook de um tenant específico.
