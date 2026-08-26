# Painel ADM do MVP

Data da decisão: 26/08/2026
Status: **DECIDIDO PARA O MVP**
Referência visual: imagem anexada pelo responsável do projeto em 26/08/2026.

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
- resumo da IA;
- motivo da classificação;
- próxima ação;
- oportunidade atual;
- estado da conversa, como `IA_ACTIVE` ou `HUMAN_ACTIVE`;
- botão `Assumir conversa`;
- botão `Devolver para IA` quando permitido.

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
- assumir conversa;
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

Mostra as métricas oficiais do piloto já definidas em `docs/product/PILOT-METRICS.md`.

A Robinson & Robinson começa sem backfill. A tela usa apenas eventos coletados a partir da ativação do piloto.

Evitar BI complexo e gráficos sem decisão associada.

## Tela `Configurações`

Concentra o que não aparece como item separado na sidebar:

- equipe e permissões;
- integração WhatsApp;
- Playbook publicado e versão;
- fontes de conhecimento aprovadas;
- templates de WhatsApp;
- política de retenção;
- integrações ativas;
- perfil/conta quando aplicável.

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

## Fora desta decisão

Esta decisão fecha o desktop visual e funcional do painel mínimo. Não define uma experiência mobile própria. Caso o painel precise de layout móvel dedicado, isso será tratado separadamente sem alterar a composição desktop aprovada.

## Critério de aceite visual

Antes de considerar o ticket do painel concluído, executar o frontend com dados de demonstração e comparar uma captura da tela `Hoje` com a referência aprovada.

Aceite exige:

- mesma composição geral;
- mesmos blocos e ordem;
- proporções equivalentes;
- estados e ações nos locais esperados;
- ausência de componentes extras que mudem a leitura da tela;
- conteúdo real mapeado para os mesmos lugares da referência.
