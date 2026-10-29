# Painel ADM do MVP

Evolução aprovada em 22/10/2026: o [cadastro self-service de empresas](COMPANY-ONBOARDING.md) acrescenta primeiros passos e conexão WhatsApp coexistente para novas empresas. A configuração comercial permanece no Meu Assistente; o painel operacional do piloto é preservado.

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
3. `Oportunidades`;
4. `Clientes`;
5. `Métricas`;
6. `Configurações`.

No rodapé da sidebar deve existir o card de estado da integração WhatsApp, mostrando:

- conectado/desconectado;
- número comercial do tenant;
- indicador visual de estado.

Para a Robinson & Robinson, o número público é `+55 13 99732-4724`.

Não criar item separado `Equipe` no menu. A gestão de equipe fica dentro de `Configurações`, preservando a sidebar da referência.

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
2. `Oportunidades`;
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
- preview de fotos e demais mídias suportadas;
- respostas rápidas contextuais quando disponíveis;
- campo de mensagem;
- anexo;
- envio.

As respostas rápidas da imagem são exemplos de forma. O conteúdo real é contextual e precisa respeitar Playbook, permissões e Conversation Lock.

#### Coluna direita: contexto comercial

Mostrar, nesta ordem visual:

- nome do contato;
- temperatura, como `Lead quente`;
- interesse;
- resumo curto em um único parágrafo, com no máximo três fatos essenciais e sem expor chaves técnicas da memória comercial;
- motivo da classificação;
- próxima ação;
- oportunidade atual;
- estado da conversa, como `AI_ACTIVE` ou `HUMAN_ACTIVE`;
- botão `Devolver para IA` quando permitido.

Quando a conversa estiver em `AI_ACTIVE`, a ação principal `Assumir conversa` fica no rodapé do chat, imediatamente abaixo do aviso de que a IA está atendendo. O contexto lateral não duplica essa ação. Em takeover manual, 15 minutos sem resposta do proprietário devolvem a conversa para a IA; uma resposta humana reinicia o prazo.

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
- ação `Enviar e deixar IA continuar`;
- ação `Assumir conversa`.

A interface não calcula preço. Ela apresenta e registra decisão humana conforme `docs/product/QUOTE-APPROVAL.md`.

#### Card 2: pagamento aguardando confirmação

Mostrar:

- cliente;
- pedido;
- sinal esperado;
- comprovante recebido;
- `Confirmar pagamento`;
- `Valor divergente`;
- `Não localizado`;
- `Assumir conversa`.

Receber comprovante não confirma pagamento. A confirmação depende de `APROVAR_PAGAMENTOS`.

#### Card 3: funil de oportunidades

Na tela `Hoje`, o resumo visual fica agrupado em quatro colunas como na referência:

1. `Em conversa`;
2. `Orçamento`;
3. `Aguardando decisão`;
4. `WON`.

Esse agrupamento é uma visão resumida. Estados internos adicionais, incluindo perda, podem continuar existindo no domínio e aparecer na tela completa de `Oportunidades`.

## Tela `Conversas`

Usa os mesmos componentes do workspace da tela `Hoje`, em espaço maior. Deve permitir:

- filtrar e buscar;
- abrir uma conversa;
- ler histórico e mídias;
- ver resumo comercial, temperatura, motivo e Next Best Action;
- responder como humano quando autorizado;
- assumir conversa pelo rodapé do chat quando a IA estiver atendendo;
- devolver para IA quando permitido;
- visualizar auditoria relevante.

Não criar um segundo padrão visual para esta tela.

## Tela `Oportunidades`

Usa o mesmo padrão visual do funil mostrado na referência, com espaço para navegar pelo pipeline completo.

No MVP deve permitir:

- visualizar cards por estágio;
- abrir contato/conversa correspondente;
- ver interesse, último valor, última atividade e pendência;
- filtrar oportunidades ganhas/perdidas quando necessário.

Não transformar o MVP em CRM genérico.

## Tela `Clientes`

Lista os contatos que já viraram clientes do tenant. Deve permitir abrir o histórico comercial e novas oportunidades sem reutilizar automaticamente preço ou escopo antigo.

## Tela `Métricas`

A tela de Métricas tem **paridade funcional entre mobile e desktop**. O conteúdo é o mesmo nos dois formatos; apenas a grade se reorganiza para aproveitar a largura disponível.

O período padrão é **Este mês**, com seletor de período no topo. A Robinson & Robinson começa sem backfill e usa apenas eventos coletados a partir da ativação do piloto.

### Cards principais

Mostrar, nesta ordem conceitual:

1. `Clientes atendidos no mês` — quantidade de contatos/clientes atendidos no período;
2. `Fecharam com a gente` — quantidade de oportunidades `WON` no período;
3. `Valor confirmado` — soma de pagamentos efetivamente confirmados por fonte/usuário autorizado no período;
4. `Orçamentos aguardando aprovação` — solicitações de orçamento que ainda dependem de decisão humana.

`Valor confirmado` nunca é calculado a partir de comprovante recebido. Só entra no indicador depois de `PAYMENT_CONFIRMED`.

### Outras métricas

Mostrar também:

- `Taxa orçamento → venda` (`QUOTE_TO_WON_RATE`);
- `Tempo médio até orçamento`/tempo até Quote Ready, usando a métrica oficial definida para o piloto;
- `Pagamentos pendentes` — valor/quantidade aguardando verificação, sem contar como receita confirmada;
- `Handoffs humanos` — quantidade de intervenções/takeovers humanos no período;
- `Principais motivos de perda` — distribuição dos motivos `LOST`;
- `Leads quentes sem próximo passo` como indicador operacional complementar quando houver dados suficientes.

### Visualização

Os quatro cards principais podem conter minigráficos de tendência quando houver mais de um ponto temporal real. Não inventar tendência no primeiro período sem histórico.

No desktop:

- usar grade ampla de quatro cards principais;
- abaixo, organizar métricas secundárias em duas ou mais colunas;
- reservar uma área maior para `Principais motivos de perda`;
- manter todo o conteúdo visível na mesma tela sem transformar a página em BI complexo.

No mobile:

- os mesmos cards e indicadores aparecem em sequência vertical/grade de duas colunas quando couber;
- não remover métricas para economizar espaço;
- `Principais motivos de perda` fica abaixo dos indicadores;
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
- takeover/reclamação/garantia → proprietário + usuários aptos a assumir a conversa;
- problema administrativo de equipe → proprietário + usuários com `GERENCIAR_EQUIPE` quando aplicável.

Usuários sem permissão para resolver uma pendência não devem receber dados sensíveis daquela ação apenas para aumentar o número de notificações.

A notificação permanece pendente até alguém assumir/resolver a ação. Marcar como lida não significa resolver. O sistema deve evitar duplicatas do mesmo evento. A cadência aprovada é: alerta imediato, novo alerta após 3 minutos, novo alerta após 10 minutos e, depois disso, um novo alerta a cada 30 minutos enquanto a pendência continuar aberta. A repetição para assim que alguém assumir ou resolver a ação.

Não gerar push urgente para toda mensagem nova, mudança de temperatura ou evento informativo.

## Regra de `LOST`

A IA não encerra oportunidade como `LOST` sozinha. Ela pode sugerir o encerramento e um motivo, mas a decisão final é humana.

A ação `Marcar como perdida` aparece na oportunidade e no contexto lateral da conversa. O usuário escolhe um motivo obrigatório:

- `Preço`;
- `Timing / adiou`;
- `Escolheu concorrente`;
- `Confiança`;
- `Sem orçamento / condição financeira`;
- `Sem fit`;
- `Sem resposta`;
- `Outro`, com nota curta obrigatória.

Usar `LOST` quando houver evidência real de encerramento daquela oportunidade. Não usar apenas porque o cliente disse `vou pensar`, ficou alguns dias sem responder, pediu desconto, teve pagamento não localizado ou deixou um orçamento vencer.

Se o cliente voltar depois, o histórico permanece. O sistema pode reabrir a oportunidade ou criar outra conforme o contexto, sem restaurar preço ou condições antigas automaticamente.

## Tela `Configurações`

Concentra o que não aparece como item separado na sidebar:

- equipe e permissões;
- integração WhatsApp;
- chaves Pix e chave padrão de recebimento;
- Playbook publicado e versão;
- fontes de conhecimento aprovadas;
- templates de WhatsApp;
- política de retenção;
- integrações ativas;
- perfil/conta quando aplicável.

### Pagamento

O proprietário pode cadastrar até cinco chaves Pix, informar tipo, rótulo e favorecido e escolher uma única chave padrão. A chave padrão ativa é a única enviada ao Sales Brain.

Membros da equipe, inclusive quem possui `APROVAR_PAGAMENTOS`, não podem alterar o destino financeiro. Platform support pode fazê-lo somente dentro do tenant selecionado e auditado. Remover uma chave desativa seu uso; se a chave padrão for removida e houver outra ativa, uma nova padrão deve ser escolhida.

O Playbook continua sendo autoridade para decidir se Pix é aceito, qual valor/sinal pode ser cobrado e em que momento do fluxo. A configuração guarda somente os dados de recebimento atuais.

### Playbook

No primeiro piloto, `Configurações` mostra:

- versão atualmente publicada;
- data da publicação;
- fontes aprovadas associadas;
- ação `Solicitar alteração` disponível ao proprietário.

O proprietário não recebe editor de prompt/Playbook nem botão de publicação. A solicitação não altera produção automaticamente: a equipe interna da Pulso revisa, prepara e publica uma nova versão validada. Versões publicadas são imutáveis. Rollback, se necessário, é operação interna para uma versão previamente aprovada e não aparece como ação self-service no MVP.

### Equipe

A interface deve respeitar `docs/product/ACCESS-CONTROL.md` e permitir, conforme autorização:

- adicionar integrante;
- revogar acesso;
- conceder/revogar `ASSUMIR_CHAT`;
- conceder/revogar `APROVAR_PAGAMENTOS`;
- conceder/revogar `VISUALIZAR_ORCAMENTOS`;
- conceder/revogar `APROVAR_REJEITAR_ORCAMENTOS`;
- conceder/revogar `GERENCIAR_EQUIPE`.

Mudanças têm efeito imediato no backend.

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

A preferência pode ser alterada em `Configurações > Geral` e pode ser exposta também no menu de perfil.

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
