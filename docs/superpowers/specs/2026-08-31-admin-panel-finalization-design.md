# Finalização do Painel ADM antes do smoke real

Data: 31/08/2026
Status: aprovado pelo responsável do projeto em 31/08/2026

## 1. Contexto

O Painel ADM do Pulso já possui a base funcional do MVP em `apps/web`: autenticação, resolução de tenant por membership, as seis áreas aprovadas, tema claro/escuro/sistema, navegação responsiva, conversas, takeover humano, orçamento, pagamento, oportunidades, clientes, métricas e configurações. O backend já expõe e protege as ações sensíveis correspondentes.

O trabalho desta etapa não cria um segundo painel e não muda a arquitetura. O objetivo é transformar a implementação já funcional em uma interface pronta para o proprietário operar antes de ativarmos OpenAI, Meta real e R2. Isso permite testar o produto inteiro com dados controlados e reduz retrabalho quando o smoke pago começar.

A referência visual e funcional canônica continua sendo `docs/product/ADMIN-PANEL.md`. Quando houver conflito, esse documento e `docs/specs/2026-08-28-pulso-mvp-pilot.md` prevalecem sobre preferências de implementação.

## 2. Problema

A base atual prova os fluxos, mas ainda concentra grande parte da interface em `app.tsx` e `styles.css` e foi construída para fechar os tickets verticais do MVP. Antes do piloto precisamos provar uma segunda coisa: um proprietário consegue abrir o painel, entender o que exige ação e resolver orçamento, pagamento, conversa e oportunidade sem conhecer a arquitetura do Pulso.

O risco desta fase é tentar "melhorar" o painel adicionando recursos. O critério é o oposto: manter o escopo já aprovado e reduzir atrito operacional.

## 3. Objetivos

1. Deixar `Hoje` utilizável como central diária de trabalho do proprietário.
2. Fazer `Conversas` permitir leitura, contexto e takeover sem troca desnecessária de tela.
3. Deixar `Oportunidades` e `Clientes` claros sem virar CRM genérico.
4. Tornar orçamento e pagamento ações curtas, explícitas e difíceis de executar no contexto errado.
5. Exibir as métricas aprovadas com leitura simples e sem tendência inventada.
6. Finalizar `Configurações`, equipe, permissões e temas dentro do escopo do MVP.
7. Garantir paridade funcional entre desktop e mobile, incluindo 320 px sem scroll horizontal global.
8. Provar os fluxos com dados controlados antes de gastar com provedores externos.

## 4. Fora de escopo

Esta etapa não adiciona:

- CRM genérico, campos customizáveis ou automação de pipeline;
- campanhas, reativação outbound ou disparos em massa;
- billing SaaS;
- onboarding self-service;
- editor de Playbook, prompt ou workflow;
- seletor multiempresa para uma identidade com vários tenants;
- WebSocket ou SSE; o polling atual continua suficiente para o piloto;
- nova biblioteca de UI ou design system;
- integração paga nova;
- ativação de OpenAI, R2, WABA Meta real ou número da Robinson & Robinson.

## 5. Princípio de implementação

A implementação será incremental sobre os componentes existentes. Não haverá reescrita da SPA.

Reutilizar primeiro `PendingCard`, `ConversationList`, `ConversationChat`, `CommercialContext`, `ConversationWorkspace`, `TodayPage`, `OpportunitiesPage`, `ClientsPage`, `MetricsPage` e `SettingsPage`.

`app.tsx` e `styles.css` podem ser divididos apenas quando a parte tocada ficar mais fácil de entender ou testar em arquivo próprio. Não criar biblioteca de componentes, tokens novos ou abstrações de layout para necessidades futuras.

Nenhuma melhoria visual pode deslocar autorização para o frontend. O backend continua sendo a autoridade de tenant, role, permission, estado de conversa, orçamento e pagamento.

## 6. Shell compartilhado

O mobile é um dos principais meios de acesso dos contratantes e, por isso, é critério de aceitação de cada fatia. Nenhuma tela é considerada concluída se estiver boa apenas no desktop.

### Desktop

Preservar a composição aprovada:

- sidebar azul-marinho fixa à esquerda;
- ordem `Hoje`, `Conversas`, `Oportunidades`, `Clientes`, `Métricas`, `Configurações`;
- status do WhatsApp no rodapé da sidebar;
- cabeçalho com `Painel ADM`, tenant, busca, notificações e usuário;
- verde reservado para ação principal, sucesso e estados positivos;
- superfícies claras, cartões pastel, bordas suaves e sombras discretas no tema claro.

O tema claro continua a referência visual canônica. Tema escuro e automático reorganizam cores, não estrutura ou conteúdo.

### Mobile

O mobile não é um aplicativo separado. Ele reorganiza as mesmas funções em uma largura menor e é tratado como canal principal de operação do proprietário e da equipe.

A navegação inferior atual pode continuar. A conversa usa o fluxo já existente de lista, chat e contexto em painéis alternados, evitando três colunas comprimidas. Nenhuma ação sensível some no mobile.

Critérios específicos do mobile:

- validar 320 px, 360 px, 390 px e 430 px;
- nenhuma tela pode criar scroll horizontal global;
- alvos de toque de ações principais devem ter área confortável para uso com o polegar;
- botões críticos não podem depender de hover;
- formulários de orçamento e pagamento devem continuar utilizáveis com o teclado virtual aberto;
- cabeçalhos, filtros e ações não podem empurrar o conteúdo principal para fora da viewport;
- ações frequentes devem ficar alcançáveis sem exigir zoom;
- textos longos, nomes de clientes e valores devem quebrar ou truncar sem deformar o layout;
- a navegação entre lista, chat e contexto deve preservar a seleção atual e oferecer retorno explícito.

## 7. Tela `Hoje`

`Hoje` é a prioridade desta etapa e define o padrão visual para o restante do painel.

### Pendências

Os quatro cards superiores permanecem nesta ordem:

1. Orçamentos aguardando valor;
2. Pagamentos para confirmar;
3. Atendimento humano;
4. Leads quentes sem próximo passo.

Cada card deve comunicar em menos de uma leitura:

- tipo da pendência;
- quantidade;
- urgência relativa;
- ação ao clicar.

O clique abre o contexto filtrado correspondente. Não criar página de dashboard intermediária.

### Números rápidos

Manter Conversas, Oportunidades, Orçamentos e Vendas. Os números funcionam como orientação de volume, sem minigráficos artificiais.

### Workspace

No desktop, preservar lista de conversas, chat e contexto comercial em três colunas. A seleção atual deve ser visualmente inequívoca.

A lista prioriza nome, temperatura, estado, última atividade e pendência. O chat mantém aparência familiar ao WhatsApp sem copiar elementos que não existem no produto. O painel de contexto mostra interesse, resumo, motivo, próxima ação, oportunidade e controle `AI_ACTIVE` ou `HUMAN_ACTIVE`.

No mobile, manter a transição lista -> chat -> contexto com retorno claro e sem perder a conversa selecionada.

### Ações inferiores

Orçamento e pagamento devem mostrar primeiro o que o proprietário precisa decidir. Informação de apoio aparece depois.

Para orçamento, a ação principal é informar/aprovar o valor e enviar deixando a IA continuar, quando o backend permitir. `Assumir conversa` continua alternativa explícita.

Para pagamento, `Confirmar pagamento`, `Valor divergente` e `Não localizado` continuam decisões separadas. Comprovante nunca recebe aparência de confirmação automática.

O funil de `Hoje` continua resumido em Em conversa, Orçamento, Aguardando decisão e WON.

## 8. Tela `Conversas`

Reutilizar o workspace de `Hoje` em área maior.

Prioridades:

- filtros e busca rápidos;
- conversa selecionada evidente;
- histórico e mídia suportada;
- temperatura, motivo e Next Best Action próximos do chat;
- takeover e devolução para IA visíveis somente quando a ação fizer sentido;
- feedback claro após envio ou mudança de controle.

Não adicionar caixas de entrada paralelas, tags livres ou automação de atendimento.

## 9. Tela `Oportunidades`

Manter um board simples baseado nos estados existentes.

Cada card precisa mostrar apenas o suficiente para decidir o próximo passo: contato, interesse, temperatura, valor vigente quando houver, última atividade e pendência atual.

Abrir um card leva ao contexto ou conversa correspondente. `WON` e `LOST` permanecem estados reais do domínio. Marcar `LOST` exige a ação humana e o motivo já definidos no backend.

Não adicionar drag-and-drop se a mudança de estágio não for uma ação de domínio aprovada. O board é uma visualização, não uma forma de burlar regras comerciais.

## 10. Tela `Clientes`

A tela lista contatos que já possuem relação de Cliente com o tenant.

A leitura principal mostra nome, última atividade, histórico comercial resumido e oportunidade atual quando existir. Abrir um cliente permite consultar histórico e seguir para a conversa ou oportunidade correspondente.

Não criar perfil CRM com campos arbitrários. Nova oportunidade não reutiliza preço ou escopo antigo automaticamente.

## 11. Tela `Métricas`

Manter o conjunto aprovado e o mesmo conteúdo em desktop e mobile.

Cards principais:

- Clientes atendidos no mês;
- Fecharam com a gente;
- Valor confirmado;
- Orçamentos aguardando aprovação.

Indicadores adicionais:

- Taxa orçamento -> venda;
- Tempo até Quote Ready;
- Pagamentos pendentes;
- Handoffs humanos;
- Principais motivos de perda;
- Leads quentes sem próximo passo quando houver dado real.

Sem histórico suficiente, mostrar o valor atual e estado vazio apropriado. Não fabricar tendência, comparação ou percentual de crescimento.

## 12. Tela `Configurações`

Manter no MVP:

- preferência Claro, Escuro e Automático;
- status da integração WhatsApp;
- equipe;
- permissões granulares;
- versão publicada do Playbook e fontes aprovadas quando já expostas pela API;
- retenção e informações operacionais já aprovadas.

Equipe fica dentro de Configurações. O proprietário não recebe editor de Playbook nem controles internos da Pulso.

## 13. Estados de interface

Toda área que depende de API deve distinguir:

- carregando;
- vazio legítimo;
- erro de leitura;
- ação em andamento;
- ação concluída;
- conflito de estado ou permissão negada.

Quando um refresh falhar, dados já carregados podem continuar visíveis com aviso, sem simular que estão atualizados. Ações de orçamento, pagamento e takeover devem impedir duplo envio enquanto a requisição estiver em andamento.

Mensagens de erro devem dizer o que o usuário pode fazer agora, sem expor stack, IDs internos ou dados de outro tenant.

## 14. Responsividade e acessibilidade

O mobile é um canal primário do produto. A finalização precisa provar:

- desktop amplo sem sobreposição de cards;
- 980 px e 760 px com reorganização consistente;
- 430 px, 390 px e 360 px legíveis e operáveis por toque;
- 320 px sem scroll horizontal global;
- foco visível por teclado;
- labels em inputs e ações críticas;
- contraste suficiente nos três temas;
- botões críticos com texto, não apenas cor ou ícone;
- `prefers-color-scheme` mantido para o modo Automático.

## 15. Dados e API

O frontend continua consumindo os endpoints existentes. Não criar endpoint novo por conveniência visual se os dados já estiverem disponíveis.

Se uma informação aprovada não existir na resposta atual, adicionar somente o menor campo ou leitura necessária, com autorização por membership/permission no backend e teste no seam HTTP correspondente.

O tenant nunca vem do navegador como autoridade. O polling atual continua ativo apenas enquanto a página estiver visível, conforme a spec do MVP.

## 16. Testes antes dos provedores pagos

A etapa termina com uma base de E2E determinística que represente o trabalho diário do proprietário sem OpenAI, Meta real ou R2.

Cenários mínimos:

1. login e carregamento do tenant autorizado;
2. `Hoje` com as quatro classes de pendência;
3. abrir conversa quente e consultar contexto;
4. assumir conversa e confirmar `HUMAN_ACTIVE`;
5. aprovar um orçamento pendente;
6. tratar pagamento como confirmado, divergente e não localizado em cenários separados;
7. conferir a atualização de oportunidade/Cliente depois de `WON`;
8. marcar `LOST` com motivo válido;
9. alterar permissões de um integrante e provar efeito da autorização;
10. navegar pelas seis áreas em desktop e nas larguras mobile 320 px, 360 px, 390 px e 430 px;
11. alternar Claro, Escuro e Automático;
12. validar 320 px sem overflow horizontal global.

Os testes continuam usando API e PostgreSQL reais de teste, adapters determinísticos para provedores e Playwright no seam do navegador. Não testar estado interno do React.

## 17. Sequência de implementação

A implementação será entregue em fatias observáveis:

1. shell compartilhado + `Hoje`;
2. `Conversas`;
3. `Oportunidades` + `Clientes`;
4. `Métricas` + `Configurações`;
5. hardening mobile, acessibilidade, estados de erro e fluxo E2E completo.

Cada fatia deve manter os checks existentes verdes. Se um problema de backend aparecer, corrigir a causa mínima antes de continuar o visual.

## 18. Critério de conclusão

Esta etapa fica pronta quando:

- as seis áreas seguem a referência aprovada;
- o proprietário consegue identificar e resolver as pendências críticas sem conhecer detalhes técnicos do Pulso;
- desktop e mobile possuem as mesmas funções;
- orçamento, pagamento e takeover continuam protegidos pelo backend;
- nenhum fluxo do painel depende de OpenAI, Meta real ou R2 para ser demonstrado com dados controlados;
- o fluxo operacional completo passa em Playwright com PostgreSQL real de teste;
- Core Evals, Client Evals, audit de dependências, build e CI continuam verdes;
- não existe falha crítica conhecida do painel;
- o próximo trabalho necessário para provar o produto é o smoke com os provedores reais.

## 19. Deploy e piloto

Implementar e testar esta etapa não autoriza go-live, conexão do número da Robinson & Robinson ou ativação do Sales Worker.

Um novo deploy do candidato no Cloudflare Pages só acontece como ação separada conforme as regras de autorização do repositório. O piloto real continua condicionado ao gate de provedores e ao smoke completo.
