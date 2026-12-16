# Painel da empresa

Data da decisão visual: 18/11/2026
Status: **ENTREGUE NA MILESTONE 12 (PAINEL PRONTO PARA VENDER)**
Referência visual aprovada: protótipo navegável em `docs/design/painel-v2/`, com prints em `docs/design/painel-v2/prints/`.
Prova de largura: `e2e/larguras.spec.ts` e prints em `docs/engineering/evidence/larguras/`.

Este documento descreve o painel entregue. As regras de produto continuam valendo: a IA nunca marca _Comprou_, o painel não envia mensagem livre e preço, desconto, prazo e condição vêm só do Playbook ou do catálogo publicado.

## Decisão visual

O protótipo `docs/design/painel-v2/` é a referência visual do painel. A implementação segue esta direção:

- largura total, sem cartão em volta da página;
- menu lateral recolhível no computador;
- barra inferior no celular;
- menos bordas e nada de cartão dentro de cartão;
- fundos suaves e espaçamento no lugar de bordas;
- densidade alta, no estilo Linear e Intercom;
- marca atual (logo, roxo e fonte);
- CSS próprio e componentes base em `apps/web/src/ui/`. Sem biblioteca de UI.

O modo escuro não faz parte desta entrega. O tema claro é o único entregue.

## Estrutura do painel

O painel usa `AppShell` (`apps/web/src/shell/shell.tsx`). A estrutura tem quatro partes.

### Menu lateral

O menu tem esta ordem fixa (`apps/web/src/shell/navigation.ts`):

1. `Hoje`;
2. `Atendimento`;
3. `CRM`;
4. `Meu Assistente`;
5. `Perfil da empresa`.

O item `Atendimento` abre a página de conversas. As abas `Conversas` e `Pendências` ficam no topo da página. O CRM só aparece quando o CRM está ligado para a empresa.

O menu recolhe para ícones. O estado fica no navegador. O rodapé mostra o aviso de WhatsApp quando a conexão não está pronta. O menu também reserva o espaço dos Primeiros passos.

### Cabeçalho

O cabeçalho mostra o nome da empresa, o botão do Perfil da empresa e o menu da conta. O menu da conta tem `Primeiros passos`, `Minha conta`, `Rever o tour` e `Sair da conta` (`apps/web/src/profile-menu.tsx`).

Faixas acima do cabeçalho mostram avisos de assinatura e alertas operacionais. Um alerta não substitui a ação: marcar como lido não resolve a pendência.

### Área principal

A área principal ocupa a largura restante e usa `Page` para o título, a descrição e as ações (`apps/web/src/ui/page.tsx`). Cada página tem carregamento com esqueleto, estado vazio e erro com `Tentar de novo`. Um erro de renderização não deixa a tela em branco (`apps/web/src/error-boundary.tsx`).

### Celular

Abaixo de 1000 px, a navegação vira barra inferior com `Atendimento`, `CRM` e `Mais`. `Mais` abre uma folha com `Hoje`, `Meu Assistente` e `Perfil da empresa` (`apps/web/src/shell/shell.tsx`). A barra mantém alvos de toque de pelo menos 44 px.

## Página `Hoje`

Arquivo: `apps/web/src/today.tsx`.

O topo tem o filtro `Hoje`, `7 dias` e `30 dias`. O filtro troca os números e as pendências sem sair da página.

A página mostra até seis métricas: conversas, vendas em _Comprou_, conversão, pendências abertas, tempo de resposta da IA e tempo de resposta humana. Métrica sem dado no banco aparece como `Sem dado`. O painel não inventa número.

Abaixo, a lista `O que precisa de você agora` reúne orçamentos sem valor, pagamentos para confirmar e pedidos de atendimento humano. Cada linha mostra o contato, a idade da pendência e uma ação. A ação abre a conversa certa no Atendimento.

No celular, o cartão dos Primeiros passos aparece no topo da página.

## Página `Atendimento`

Arquivo: `apps/web/src/conversations.tsx`.

A página tem três painéis: lista, conversa e contexto comercial. As laterais recolhem pelo botão e pelos atalhos `[` e `]`.

A lista tem filtros `Todos`, `Quentes`, `Aguardando ADM`, `Humano` e `IA`, além de busca por nome e telefone. A conversa mostra o histórico e as mídias. O contexto mostra temperatura, interesse, o resumo curto do dono, próxima ação, Etapa, etiquetas e o estado da conversa. O motivo da classificação fica recolhido em **Por que esta classificação**.

O painel não tem caixa de envio, nem botão de assumir. O dono responde pelo app do WhatsApp Business. O estado aparece com contagem: `IA atendendo`, `Pendência aberta · responda pelo WhatsApp` ou `Você está atendendo · a IA volta em 12 min`.

Quando a IA para de responder por um pedido de atendimento humano ou por falta de conhecimento, o painel mostra o aviso de cliente esperando:

- uma faixa vermelha no topo de todas as telas, enquanto houver conversa em silêncio;
- um pop-up a cada acesso ao painel e sempre que surgir uma conversa nova em silêncio;
- em cada cliente, **Abrir conversa** e **Devolver para a IA**. Devolver fecha o pedido de humano que ele já responde e os bloqueios da própria IA; a IA volta na hora. Orçamento, pagamento e condição fora da política abertos continuam esperando a ação própria e não impedem a volta.

No celular, a conversa abre em tela própria e tem botão de voltar.

## Página `CRM`

Arquivo: `apps/web/src/crm.tsx`.

O CRM tem duas visões: quadro por Etapa e lista de contatos. O quadro mostra uma coluna por Etapa do funil. A busca vale para nome e telefone. A lista permite cadastrar contato, editar etiquetas e campos e abrir a conversa.

Cada card mostra interesse, último valor, última atividade e pendência. As ações do card são as únicas ações comerciais do painel: enviar orçamento, confirmar pagamento e enviar `Pagamento não identificado` (`apps/web/src/crm-quote-card.tsx`, `apps/web/src/crm-payment-card.tsx`).

A IA move o contato entre as Etapas de percurso. Ela pode marcar _Sem interesse_ e nunca marca _Comprou_. _Comprou_ só acontece pelo botão **Confirmar pagamento**, com autorização no backend.

## Página `Meu Assistente`

Arquivos: `apps/web/src/assistant.tsx`, `apps/web/src/assistant-configurator.tsx`, `apps/web/src/assistant-simulator.tsx`.

A página usa a largura total e tem quatro etapas: configurar, revisar, testar e publicar.

- A entrevista faz uma pergunta por vez. Cada pergunta de decisão traz um exemplo com o botão `Usar como base`.
- O rascunho salva sozinho e mostra `Salvando…` e `Salvo há 2 s`.
- O dono informa o site da empresa em `Estudar site`. O assistente lê até cinco páginas públicas, preenche o rascunho e marca os campos com `Vindo do site`. Preços e prazos do site aparecem como `Confirme este preço` até o dono aprovar.
- O teste tem cara de conversa do WhatsApp, com balões, horário e `digitando…`. O teste não envia mensagem real.
- `Publicar` pede confirmação. Depois da publicação, a faixa mostra a versão ativa no WhatsApp.

O proprietário publica pelo painel. A versão publicada é imutável. Não existe editor de prompt separado nem publicação automática: publicar é uma ação explícita do proprietário.

`Mais ajustes` reúne identidade, tom, limites, catálogo e publicação. `Adicionar serviço` abre o catálogo. `Dados da empresa` abre a entrevista de dados do negócio.

A conversa também conhece a agenda. Quando o dono informa a capacidade de um serviço já configurado ("tenho 3 boxes de lavagem"), o Meu Assistente grava a capacidade na configuração da agenda e confirma o valor novo. Serviço ausente da agenda, nome que combina com mais de um serviço ou serviço só no catálogo fazem o assistente perguntar ou explicar como marcar "Precisa de horário" e a duração em Perfil da empresa > Integrações, sem gravar nada. Sem Google Agenda conectado, ele orienta a conectar e também não grava. Só o proprietário altera a capacidade pela conversa. O assistente explica a aba Integrações: conexão do Google Agenda, serviços com duração e capacidade, horário de funcionamento com intervalos e prazo da reserva sem Pix (15, 30 ou 60 minutos).

## Página `Perfil da empresa`

Arquivo: `apps/web/src/settings.tsx` e `apps/web/src/company-profile-tabs.tsx`.

A página tem nove abas, nesta ordem fixa:

1. `Dados`;
2. `WhatsApp`;
3. `Integrações`;
4. `Produtos e serviços`;
5. `Meu Assistente`;
6. `Pagamento`;
7. `Equipe`;
8. `Privacidade`;
9. `Assinatura`.

A aba aberta fica no endereço, como `#perfil/pagamento`.

### Dados

Mostra nome, dados públicos, endereço, telefone, horário de atendimento e o proprietário. Só o proprietário altera os dados. O horário informa o atendimento; a IA continua disponível 24 horas.

### WhatsApp

Mostra o estado da conexão, o número comercial e o botão `Reconectar` quando a conexão cai. Os templates aprovados ficam nesta aba. Conectar ou reconectar nunca liga a IA. O cliente nunca vê a palavra "Kapso".

### Integrações

O proprietário conecta o Google Agenda da empresa pelo consentimento Google. O card `Google Agenda` explica que a IA consulta horários livres e cria reservas na agenda principal, e que as notificações chegam pelo app do Google Agenda no celular. Conectado, mostra a conta Google e permite `Desconectar`, que revoga o acesso no Google. Sem `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET` no servidor, o card diz que a integração está indisponível.

O `state` do OAuth é assinado, de uso único e expira em 10 minutos; o PKCE fica no servidor. Um cookie `pulso_gcal_oauth` prende o fluxo ao navegador que o iniciou e o banco guarda só o hash dele: sem o cookie, ou com o cookie de outra tentativa, a volta não troca o código nem grava conexão. O token nunca vai para o navegador. A volta do Google abre esta aba com `?google=connected`, `?google=missing_scopes` (o consentimento não liberou agenda) ou `?google=error`. As configurações de duração, capacidade e horário de funcionamento só aparecem depois da conexão, na issue #438.

Conectado o Google, o backend guarda a configuração da agenda em `GET` e `PUT /api/integrations/google-calendar/settings`. Só o proprietário lê e grava, e sem conexão ativa as duas rotas respondem `google_not_connected`. `GET` devolve `{ settings, catalogServices }`: os serviços vêm do catálogo publicado e são identificados pelo id estável do item. A configuração tem o fuso `America/Sao_Paulo`, o prazo da reserva sem Pix (15, 30 ou 60 minutos, padrão 30), o horário por dia da semana com intervalos e, por serviço, a duração em minutos (5 a 720) e a capacidade (1 a 50, padrão 1). Dia ausente da semana significa fechado. O `PUT` valida tudo no backend e devolve `400` com `fieldErrors` por campo, em caminhos como `services.0.durationMinutes` e `weeklyHours.1.close`; o nome do serviço é sempre o do catálogo publicado, nunca o enviado pelo cliente.

Com o Google conectado, a seção `Agenda` aparece abaixo do card. `Serviços com horário` marca quais serviços do catálogo publicado precisam de horário, com `Duração (min)` e `Capacidade` (padrão 1, com a dica `Quantos atendimentos ao mesmo tempo`). `Horário de funcionamento` lista segunda a domingo, com `Aberto`, abre, fecha e intervalos removíveis em `Adicionar intervalo`. `Prazo para o Pix` escolhe 15, 30 (padrão) ou 60 minutos, com a dica de que a reserva é cancelada se o Pix não for confirmado nesse prazo. Um único `Salvar agenda` grava a configuração; um erro `400` do backend aparece sob o campo que o gerou e nada é salvo. Sem o Google conectado, a seção não é renderizada.

### Produtos e serviços

Reúne os produtos e serviços com nome, descrição e condições. A IA só cita o que estiver publicado.

### Meu Assistente

Mostra a versão realmente ativa no WhatsApp, com data e quem publicou, e as versões anteriores. Um rascunho salvo que ainda difere da versão ativa aparece como `Rascunho salvo`, com a data de salvamento. A área lê a mesma fonte do atendimento (`assistant_profile_active`) e se atualiza ao voltar para a aba. As ações principais ficam na página `Meu Assistente`.

### Pagamento

O proprietário cadastra até cinco chaves Pix, com tipo, rótulo e favorecido, e escolhe uma chave padrão. A chave padrão ativa é a única enviada ao Sales Brain. Integrantes não alteram o destino financeiro.

### Equipe

Lista integrantes e convites pendentes. Conforme a permissão, permite convidar, revogar acesso, reenviar convite e conceder ou revogar `APROVAR_PAGAMENTOS`, `VISUALIZAR_ORCAMENTOS`, `APROVAR_REJEITAR_ORCAMENTOS` e `GERENCIAR_EQUIPE`. As mudanças valem no backend na hora.

### Privacidade

Mostra a política de retenção vigente e o canal para pedidos de privacidade. Segue `docs/product/PRIVACY-NOTICE.md` e `docs/product/PRIVACY-RETENTION.md`.

### Assinatura

Mostra o plano mensal, o estado `ativa`, `pendente`, `pausada` ou `cancelada`, o vencimento e a forma de pagamento. Cartão e Pix Automático são cobrados no Checkout hospedado da Stripe; a gestão fica no Customer Portal da Stripe. O botão `Cancelar assinatura` vale até o fim do mês pago.

## Página `Minha conta`

Arquivo: `apps/web/src/my-account.tsx`.

A pessoa troca o próprio nome e a própria senha. O e-mail aparece só para leitura. A troca de senha pede a senha atual e encerra as outras sessões. A página tem o botão `Voltar ao painel`.

## `Primeiros passos`

Arquivo: `apps/web/src/first-steps.tsx`.

A lista aparece para empresas criadas pelo cadastro público. No computador, fica no menu lateral. No celular, é um cartão na página `Hoje`.

A ordem é: Explicar o negócio, Testar a IA com 3 perguntas, Publicar o assistente, Conectar o WhatsApp, Ligar a IA e Primeira conversa real. Com cobrança ligada, o passo Conectar o WhatsApp vira Assinar e conectar.

Cada passo abre a página real do painel. O progresso vem dos fatos do banco, nunca de um estado de tour. Ao voltar ao painel, a empresa retoma o passo em que parou. Conectar o WhatsApp nunca liga a IA. A lista some quando tudo termina e pode ser reaberta pelo menu da conta. Empresa fora do cadastro público, como o piloto, não tem a lista.

## Tour guiado

Arquivo: `apps/web/src/tour.tsx`.

O tour tem de dois a quatro destaques por tela. Ele abre na primeira visita de cada tela e mostra `Pular`, `Próximo` e `Concluir`. `Esc` fecha o tour. O menu da conta tem `Rever o tour`. O estado fica no backend, por usuário. As animações respeitam `prefers-reduced-motion`.

## Telas de acesso

Arquivos: `apps/web/src/access-form.tsx`, `apps/web/src/signup.tsx`, `apps/web/src/invite.tsx`.

As telas de acesso ficam fora do painel: entrar, criar conta, confirmar o e-mail com Código de verificação, redefinir a senha e aceitar Convite de acesso. Elas herdam os tokens visuais do painel e cabem em 320 px. A jornada completa está em `COMPANY-ONBOARDING.md`.

## Larguras provadas

`e2e/larguras.spec.ts` abre cada tela em 320, 390, 1280, 1440 e 1920 px, com e sem dados. A prova falha se houver rolagem horizontal no documento ou no corpo, elemento de estrutura cortado fora da tela ou sobreposição entre abas, ações de página, botões principais, cartões de métrica e linhas de pendência.

A matriz tem 175 provas: 150 do painel (15 superfícies em 5 larguras, com e sem dados) e 25 das telas de acesso (5 telas em 5 larguras).

Os prints ficam em `docs/engineering/evidence/larguras/` e somam 130 arquivos: uma imagem por superfície do painel em cada largura com dados, o estado vazio do painel em 390 e 1440 px e as cinco telas de acesso em cada largura. O nome segue `<tela>-<largura>-<com|sem>-dados.png`.

## Regras de fidelidade visual

- Não mudar o menu lateral para navegação superior.
- Não trocar a página `Hoje` por um painel de gráficos.
- Não remover a conversa central do Atendimento.
- Não mover o contexto comercial para modal como padrão.
- Não criar uma segunda direção visual.
- Não adicionar widgets ao `Hoje` sem aprovação.

Acessibilidade básica, estados de carregamento, vazio e erro continuam obrigatórios.
