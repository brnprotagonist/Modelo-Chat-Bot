# Painel ADM do MVP

Data da decisão: 26/08/2026
Status: **DECIDIDO PARA O MVP**
Referência visual: imagem anexada pelo responsável do projeto em 26/08/2026.
Checklist pré-gate de implementação: `ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md`.

## Decisão visual

O Painel ADM deve reproduzir a referência visual aprovada com fidelidade máxima no desktop. A composição, ordem dos blocos, hierarquia, densidade, navegação, cartões, lista de conversas, chat, painel lateral e cards inferiores não devem ser redesenhados durante a implementação sem nova aprovação.

"Idêntico" neste documento significa:

- mesma estrutura visual e mesma ordem dos componentes;
- mesma organização do menu lateral;
- mesma hierarquia de informação;
- mesmas famílias de cartões e estados visuais;
- mesma proporção geral entre sidebar, lista, chat e painel de contexto;
- mesma linguagem visual: fundo claro, sidebar azul-marinho, verde como ação principal, cartões pastel, bordas suaves, cantos arredondados e sombras discretas;
- dados, nomes, contagens, fotos e valores são dinâmicos e devem refletir o tenant real, não os dados fictícios da imagem.

A referência desktop é canônica. Não criar uma segunda direção visual para o MVP.

## Estrutura fixa da sidebar

A sidebar segue exatamente esta ordem:

1. `Hoje`;
2. `Conversas`;
3. `CRM`;
4. `Clientes`;
5. `Métricas`;
6. `Perfil da empresa`.

No rodapé da sidebar deve existir o card de estado da integração WhatsApp, mostrando:

- conectado/desconectado;
- número comercial do tenant;
- indicador visual de estado.

Para a Robinson & Robinson, o número público é `+55 13 99732-4724`.

Não criar item separado `Equipe` no menu. A gestão de equipe fica dentro de `Perfil da empresa`, na aba Equipe, preservando a sidebar da referência.

## Cabeçalho

O topo da área principal mantém:

- título `Painel ADM`;
- subtítulo do produto/tenant;
- busca;
- notificações;
- avatar do usuário autenticado;
- nome do usuário;
- papel/identificação administrativa;
- menu da conta.

No piloto, o usuário inicial é Daniel Prado. O conteúdo deve ser dinâmico para outros usuários/tenants.

## Tela `Hoje`

A tela inicial reproduz a composição da referência.

### Linha de pendências

Quatro cartões, nesta ordem:

1. `Orçamentos aguardando valor`;
2. `Pagamentos para confirmar`;
3. `Atendimento humano`;
4. `Leads quentes sem próximo passo`.

Cada cartão exibe a contagem atual e abre a lista já filtrada para aquela pendência.

### Linha de números rápidos

Quatro números, nesta ordem:

1. `Conversas`;
2. `Contatos`;
3. `Orçamentos`;
4. `Vendas`.

Esses números usam somente dados do tenant atual.

### Workspace principal

A área central tem três colunas.

#### Coluna esquerda: lista de conversas

Filtros visíveis, na mesma ordem da referência:

- `Todos`;
- `Quentes`;
- `Aguardando ADM`;
- `Humano`;
- `IA`.

Também contém:

- busca de conversas;
- nome/avatar do contato;
- temperatura ou tipo do contato;
- estado resumido;
- horário da última atividade;
- contador de mensagens/pendências quando aplicável;
- carregamento de mais conversas.

#### Coluna central: conversa

A conversa deve parecer uma inbox do WhatsApp dentro do painel e manter:

- cabeçalho do contato;
- última atividade;
- badge `WhatsApp`;
- mensagens em bolhas;
- preview de fotos e demais mídias suportadas.

O Atendimento só mostra o histórico: não há campo de mensagem nem envio livre no painel. As ações humanas ficam nos cards do CRM.

#### Coluna direita: contexto comercial

Mostrar, nesta ordem visual:

- nome do contato;
- temperatura, como `Lead quente`;
- interesse;
- resumo curto em um único parágrafo, com no máximo três fatos essenciais e sem expor chaves técnicas da memória comercial;
- motivo da classificação;
- próxima ação;
- Etapa atual e etiquetas;
- estado da conversa, como `AI_ACTIVE` ou `HUMAN_ACTIVE`.

A IA fica em silêncio enquanto a pendência de Handoff está aberta. A pessoa age pelos cards do CRM. A IA volta 15 minutos depois da última ação humana que resolveu a pendência. Cada ação humana reinicia os 15 minutos. Sem ação humana, o dono recebe um lembrete a cada 30 minutos.

O backend continua sendo a autoridade para permissões e estado. A interface nunca transforma um botão visível em autorização implícita.

### Linha inferior

A referência possui três cards principais.

#### Card 1: orçamento

Mostrar:

- identificador do orçamento;
- serviço;
- material;
- medida/contexto relevante;
- local;
- valor aprovado;
- entrada;
- prazo/validade aplicável;
- ação `Enviar orçamento`.

A interface não calcula preço. Ela apresenta e registra decisão humana conforme `docs/product/QUOTE-APPROVAL.md`.

#### Card 2: pagamento aguardando confirmação

Mostrar:

- cliente;
- pedido;
- sinal esperado;
- comprovante recebido;
- `Confirmar pagamento`;
- `Pagamento não identificado`.

Receber comprovante não confirma pagamento. A confirmação depende de `APROVAR_PAGAMENTOS`.

#### Card 3: resumo do funil por Etapa

Na tela `Hoje`, o resumo visual agrupa as Etapas em quatro colunas:

1. `Em atendimento`;
2. `Aguardando orçamento`;
3. `Aguardando pagamento`;
4. `Comprou`.

Esse agrupamento é uma visão resumida. O Kanban do CRM mostra as oito Etapas.

## Tela `Conversas`

Usa os mesmos componentes do workspace da tela `Hoje`, em espaço maior. Deve permitir:

- filtrar e buscar;
- abrir uma conversa;
- ler histórico e mídias;
- ver resumo comercial, temperatura, motivo e Next Best Action;
- ver a Etapa do contato e as etiquetas;
- visualizar auditoria relevante.

Não criar um segundo padrão visual para esta tela.

## Tela `CRM`

Usa o mesmo padrão visual do funil mostrado na referência, com espaço para navegar pelo pipeline completo por Etapa.

No MVP deve permitir:

- visualizar cards por Etapa;
- abrir contato/conversa correspondente;
- ver interesse, último valor, última atividade e pendência;
- filtrar contatos em `Comprou` ou `Sem interesse` quando necessário;
- agir pelas ações do card, como `Enviar orçamento` e `Confirmar pagamento`.

Não transformar o MVP em CRM genérico.

## Tela `Clientes`

Lista os contatos em `Comprou`. Deve permitir abrir o histórico comercial e novas compras sem reutilizar automaticamente preço ou escopo antigo.

## Tela `Métricas`

A tela de Métricas tem **paridade funcional entre mobile e desktop**. O conteúdo é o mesmo nos dois formatos; apenas a grade se reorganiza para aproveitar a largura disponível.

O período padrão é **Este mês**, com seletor de período no topo. A Robinson & Robinson começa sem backfill e usa apenas eventos coletados a partir da ativação do piloto.

### Cards principais

Mostrar, nesta ordem conceitual:

1. `Clientes atendidos no mês` — quantidade de contatos/clientes atendidos no período;
2. `Fecharam com a gente` — quantidade de contatos em `Comprou` no período;
3. `Valor confirmado` — soma de pagamentos efetivamente confirmados por fonte/usuário autorizado no período;
4. `Orçamentos aguardando aprovação` — solicitações de orçamento que ainda dependem de decisão humana.

`Valor confirmado` nunca é calculado a partir de comprovante recebido. Só entra no indicador depois de `PAYMENT_CONFIRMED`.

### Outras métricas

Mostrar também:

- `Taxa orçamento → venda` (`QUOTE_TO_SALE_RATE`);
- `Tempo médio até orçamento`/tempo até Quote Ready, usando a métrica oficial definida para o piloto;
- `Pagamentos pendentes` — valor/quantidade aguardando verificação, sem contar como receita confirmada;
- `Handoffs humanos` — quantidade de Handoffs no período;
- `Sem interesse` — quantidade de contatos que recusaram no período;
- `Leads quentes sem próximo passo` como indicador operacional complementar quando houver dados suficientes.

### Visualização

Os quatro cards principais podem conter minigráficos de tendência quando houver mais de um ponto temporal real. Não inventar tendência no primeiro período sem histórico.

No desktop:

- usar grade ampla de quatro cards principais;
- abaixo, organizar métricas secundárias em duas ou mais colunas;
- reservar uma área maior para `Sem interesse`;
- manter todo o conteúdo visível na mesma tela sem transformar a página em BI complexo.

No mobile:

- os mesmos cards e indicadores aparecem em sequência vertical/grade de duas colunas quando couber;
- não remover métricas para economizar espaço;
- `Sem interesse` fica abaixo dos indicadores;
- o seletor de período permanece no topo.

Evitar BI complexo e gráficos sem decisão associada.

## Notificações operacionais críticas

O sino e os cards de pendência representam trabalho que exige ação humana. A prioridade é reduzir o tempo em que o cliente fica parado esperando uma decisão.

Gerar notificação imediata quando houver:

- orçamento aguardando valor/decisão;
- desconto, parcelamento, juros ou condição especial aguardando autorização;
- comprovante/pagamento aguardando verificação;
- pedido explícito de atendimento humano;
- garantia, reclamação ou conflito que exija humano;
- knowledge gap ou dúvida técnica que impeça a IA de responder com segurança;
- falha crítica de envio/IA que interrompa a continuidade do cliente.

Roteamento por capacidade:

- orçamento/condição comercial → proprietário + usuários autorizados a aprovar/rejeitar orçamentos;
- pagamento → proprietário + usuários com `APROVAR_PAGAMENTOS`;
- reclamação, garantia ou pedido de humano → proprietário + usuários com permissão de atendimento;
- problema administrativo de equipe → proprietário + usuários com `GERENCIAR_EQUIPE` quando aplicável.

Usuários sem permissão para resolver uma pendência não devem receber dados sensíveis daquela ação apenas para aumentar o número de notificações.

A notificação permanece pendente até alguém resolver a ação. Marcar como lida não significa resolver. O sistema deve evitar duplicatas do mesmo evento. A cadência aprovada é: alerta imediato e, depois disso, um novo lembrete a cada 30 minutos enquanto a pendência continuar aberta. A repetição para assim que alguém resolver a ação.

Não gerar push urgente para toda mensagem nova, mudança de temperatura ou evento informativo.

## Regra de *Sem interesse*

A IA pode marcar *Sem interesse* quando o cliente recusa claramente a compra. Ela nunca marca *Comprou*.

`Sem interesse` é reversível. Se o cliente voltar com interesse, a Etapa passa a *Em atendimento* e o histórico permanece, sem restaurar preço ou condições antigas automaticamente.

Não usar *Sem interesse* apenas porque o cliente disse `vou pensar`, ficou alguns dias sem responder, pediu desconto ou deixou um orçamento vencer. Esses casos continuam nas Etapas do funil até a próxima ação do cliente.

## Tela `Perfil da empresa`

Substitui `Configurações` e concentra o que não aparece como item separado na sidebar. A ordem das abas é fixa:

1. `Dados`;
2. `WhatsApp`;
3. `Produtos e serviços`;
4. `Meu Assistente`;
5. `Pagamento`;
6. `Equipe`;
7. `Privacidade`;
8. `Assinatura`.

### Dados

Mostra o nome da empresa, os dados públicos e o proprietário. O tema claro, escuro ou automático também é escolhido aqui.

### WhatsApp

Mostra o estado da conexão, o número comercial e o botão `Reconectar` quando a conexão cai. Os templates aprovados também ficam aqui.

Conectar ou reconectar nunca liga a IA. A empresa usa coexistência pela Kapso, e o cliente nunca vê a palavra "Kapso". A jornada completa está em `COMPANY-ONBOARDING.md`.

### Produtos e serviços

Reúne os produtos e serviços que a empresa vende, com nome, descrição e condições. A IA só cita o que estiver publicado.

Preço, desconto, prazo e disponibilidade continuam vindo só do Playbook ou do catálogo publicado.

### Meu Assistente

O proprietário explica o negócio no passo 1 do Assistente de configuração. O passo 2 testa a configuração no simulador, sem WhatsApp real.

No primeiro piloto, a aba também mostra a versão publicada e a data da publicação. O proprietário pode pedir `Solicitar alteração`, mas não recebe editor de prompt nem botão de publicação.

A solicitação não altera produção automaticamente: a equipe interna da Pulso revisa, prepara e publica uma nova versão validada. Versões publicadas são imutáveis. Rollback, se necessário, é operação interna para uma versão previamente aprovada e não aparece como ação self-service no MVP.

### Pagamento

O proprietário pode cadastrar até cinco chaves Pix, informar tipo, rótulo e favorecido e escolher uma única chave padrão. A chave padrão ativa é a única enviada ao Sales Brain.

Membros da equipe, inclusive quem possui `APROVAR_PAGAMENTOS`, não podem alterar o destino financeiro. Platform support pode fazê-lo somente dentro do tenant selecionado e auditado. Remover uma chave desativa seu uso; se a chave padrão for removida e houver outra ativa, uma nova padrão deve ser escolhida.

O Playbook continua sendo autoridade para decidir se Pix é aceito, qual valor/sinal pode ser cobrado e em que momento do fluxo. A configuração guarda somente os dados de recebimento atuais.

### Equipe

A interface deve respeitar `docs/product/ACCESS-CONTROL.md` e permitir, conforme autorização:

- adicionar integrante;
- revogar acesso;
- conceder/revogar `APROVAR_PAGAMENTOS`;
- conceder/revogar `VISUALIZAR_ORCAMENTOS`;
- conceder/revogar `APROVAR_REJEITAR_ORCAMENTOS`;
- conceder/revogar `GERENCIAR_EQUIPE`.

Mudanças têm efeito imediato no backend.

### Privacidade

Mostra a política de retenção vigente e o canal para pedidos de privacidade. Segue `docs/product/PRIVACY-NOTICE.md` e `docs/product/PRIVACY-RETENTION.md`.

### Assinatura

Mostra o plano mensal, o estado `ativa`, `pendente`, `pausada` ou `cancelada`, o vencimento e a forma de pagamento. A faixa de atraso aparece aqui.

O Pix usa QR code na página da Pulso. O cartão usa só o checkout hospedado da AmploPay, e o número do cartão nunca passa pelo servidor da Pulso. A liberação do checkout de cartão depende da resposta do suporte da AmploPay (#346).

O botão `Cancelar assinatura` vale até o fim do mês pago. A AmploPay não documenta cancelamento por API; até isso existir, o Brian cancela no painel da AmploPay depois de um alerta.

## Regras de fidelidade visual

A implementação deve usar a imagem aprovada como referência de revisão visual. Para desktop:

- não mudar a sidebar para navegação superior;
- não trocar a tela `Hoje` por dashboard de gráficos;
- não remover a conversa central;
- não mover o contexto comercial para modal como padrão;
- não separar orçamento e pagamento em páginas obrigatórias para executar as ações principais;
- não adicionar widgets ao `Hoje` sem aprovação;
- não criar tema visual alternativo no MVP;
- manter o painel compacto, operacional e orientado a ação.

Acessibilidade básica, estados de loading/erro/vazio e comportamento seguro continuam obrigatórios mesmo quando não aparecem na imagem de referência.

## Mobile aprovado

O mobile segue a mesma identidade e arquitetura de informação do desktop, adaptada para toque e largura reduzida. A referência mobile aprovada mantém:

- cabeçalho compacto;
- navegação inferior para as áreas principais e acesso a `Mais`;
- menu lateral/overlay com a mesma ordem lógica da sidebar desktop;
- cards de `Hoje`;
- conversa em tela própria;
- contexto comercial em tela própria;
- orçamento/pagamento em cards verticais;
- funil em colunas compactas;
- tela `Métricas` com o mesmo conteúdo da versão desktop.

A adaptação mobile pode separar em telas componentes que no desktop aparecem lado a lado, mas não pode eliminar informação ou ação aprovada.

## Tema claro, escuro e automático

O Painel ADM oferece três preferências de aparência:

- `Claro`;
- `Escuro`;
- `Automático do sistema`.

O tema claro é a referência visual original. O tema escuro mantém **paridade total** de layout, funções, dados, permissões e estados. Só muda a camada visual: fundos, superfícies, contraste, bordas, ícones e tons de status.

Regras do tema escuro:

- não usar preto puro como superfície predominante; preferir grafite/azul-marinho escuro;
- cards ficam em superfícies escuras levemente diferenciadas;
- verde continua sendo a cor principal de ação/sucesso;
- azul continua informativo;
- amarelo/laranja continua atenção;
- vermelho continua urgência/erro;
- texto primário usa branco suave e texto secundário usa cinza claro;
- chat mantém contraste entre mensagens recebidas e enviadas;
- métricas mantêm exatamente os mesmos cards e gráficos do tema claro.

A preferência pode ser alterada em `Perfil da empresa > Dados` e pode ser exposta também no menu de perfil.

## Fora desta decisão

Não está aprovada uma direção visual alternativa. Mobile, desktop, tema claro e tema escuro são variações responsivas/visuais do **mesmo Painel ADM**, não produtos diferentes.

## Critério de aceite visual

Antes de considerar o ticket do painel concluído, executar o frontend com dados de demonstração e comparar uma captura da tela `Hoje` com a referência aprovada.

Aceite exige:

- mesma composição geral;
- mesmos blocos e ordem;
- proporções equivalentes;
- estados e ações nos locais esperados;
- ausência de componentes extras que mudem a leitura da tela;
- conteúdo real mapeado para os mesmos lugares da referência.
