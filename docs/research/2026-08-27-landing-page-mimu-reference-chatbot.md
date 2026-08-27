# Relatório de referência da landing page para o Modelo Chat Bot

Data: 27/08/2026
Fonte analisada: https://mimu.up.railway.app/

## Objetivo

Usar a landing page da Mimu como referência direta de estrutura, ritmo, layout, interações e animações para uma landing page comercial do Modelo Chat Bot.

A proposta é manter a lógica visual da página praticamente 1:1, mas trocar todos os exemplos, textos, telas e provas de produto para mostrar o Modelo Chat Bot como um vendedor virtual de WhatsApp para pequenos e médios negócios.

## O que a página de referência faz

A página vende o produto sem depender de texto longo. Ela usa o próprio produto como demonstração visual durante toda a rolagem.

A estrutura observada é:

1. loader de entrada com símbolo da marca;
2. header flutuante translúcido;
3. hero com prova social, headline, subtítulo, CTA e mockup de telefone;
4. cards de números abaixo do hero;
5. seção de produto com três cards grandes;
6. seção de depoimentos com cards escuros em composição alternada;
7. diagnóstico interativo;
8. seção de segurança/confiança;
9. preços com seletor mensal/anual;
10. FAQ em accordion;
11. footer.

A página também usa parallax, entrada por scroll, palavras entrando em sequência, cards flutuantes, animação contínua no mockup principal e microinterações em botões e ícones.

## Direção visual identificada

### Tipografia

- Geist como fonte principal de interface e títulos;
- Geist Mono para etiquetas e pequenos títulos em caixa alta;
- Indie Flower como fonte de apoio de marca em pontos específicos.

### Cores observadas

- fundo claro próximo de `#f7f6f3` / `#f8f8f6`;
- preto principal `#0a0a0a`;
- preto secundário `#1e1e2e`;
- coral `#ff3d2e`;
- verde `#2dbe8c`;
- âmbar `#f4a653`;
- verde neon `#ccff00` em alguns elementos;
- branco.

A LP do chatbot pode manter a mesma composição e contraste. A cor de destaque deve ser definida junto com a identidade final do produto. Enquanto não houver identidade oficial, a implementação pode manter uma paleta equivalente, sem copiar obrigatoriamente a marca Mimu.

## Animações identificadas

### Loader

Tela cheia antes da página aparecer. O símbolo da marca é desenhado e cresce. A camada de fundo desaparece por `clip-path`.

Adaptação: usar o símbolo/logo do Modelo Chat Bot. Caso a identidade ainda não esteja definida, criar um símbolo provisório apenas para desenvolvimento e substituí-lo depois.

### Header

Header fixo, arredondado, com fundo translúcido, blur e transição de tamanho/aparência.

Adaptação de navegação:

- Produto
- Como funciona
- Resultados
- Planos
- Dúvidas
- CTA: "Quero conhecer"

### Reveal de palavras

Headlines entram palavra por palavra de baixo para cima, com pequenos delays.

Usar o mesmo comportamento em hero e títulos grandes das seções.

### Parallax

Foram encontrados 8 elementos com parallax na página de referência. O hero concentra o efeito.

Na LP do chatbot, o mockup central pode ter ao redor:

- Lead quente
- Orçamento aguardando aprovação
- Pagamento recebido
- ADM necessário
- Cliente convertido
- gráfico de conversas/orçamentos/vendas

Cada card deve responder levemente ao cursor no desktop e ao scroll no mobile.

### Hero float

Elementos usam animação contínua de flutuação, com durações diferentes para evitar movimento mecânico.

### Entrada por scroll

Cards entram com translateY + opacity. Os delays variam entre elementos para criar ritmo.

### Accordion

FAQ usa painéis expansíveis com acessibilidade por `aria-expanded` e conteúdo associado.

## Estrutura proposta 1:1 para o chatbot

## 1. Hero

### Papel da seção

Explicar em segundos o que o produto faz e mostrar visualmente que ele atende clientes no WhatsApp enquanto o dono trabalha.

### Estrutura mantida

- pequena prova social no topo;
- headline em duas linhas;
- subtítulo;
- CTA;
- observação curta abaixo do CTA;
- telefone central;
- cards flutuantes ao redor;
- quatro números/benefícios logo abaixo.

### Headline proposta

"Enquanto você trabalha, seu WhatsApp continua vendendo."

Alternativa mais direta:

"Seu cliente chama. O bot atende, vende e te entrega quem está pronto para fechar."

A primeira encaixa melhor no layout atual da Mimu porque preserva o mesmo ritmo curto e emocional.

### Subtítulo

"Um vendedor virtual especializado no seu negócio para responder clientes, tirar dúvidas, recomendar, orçar, cobrar e identificar quem está pronto para comprar."

### CTA

Para a fase comercial inicial, não prometer teste grátis se ainda não existir fluxo real de trial.

Opções coerentes:

- "Quero ver funcionando"
- "Agendar demonstração"
- "Quero um bot para minha empresa"

### Mockup do telefone

Em vez do painel financeiro da Mimu, o telefone deve mostrar uma conversa realista de WhatsApp.

Exemplo de sequência animada:

Cliente: "Oi, vocês reformam sofá de canto?"

Bot: "Reformamos sim. Se puder me mandar uma foto do sofá, já consigo entender melhor o modelo e te orientar."

Cliente envia foto.

Bot: "Perfeito. Pelo modelo, consigo adiantar o que precisamos avaliar para o orçamento. Você quer manter o mesmo tecido ou está pensando em trocar?"

O conteúdo deve ser curto e trocar automaticamente durante o hero.

### Cards flutuantes do hero

No lugar de faturamento/meta/agenda:

Card 1
"Lead quente"
"Cliente pediu orçamento e quer fechar esta semana."

Card 2
"Orçamento pronto"
"Faltando apenas aprovação do proprietário."

Card 3
"Pagamento recebido"
"Comprovante enviado para verificação."

Card 4
"Venda concluída"
"Cliente marcado como WON e atendimento entregue ao humano."

Card 5 opcional
"3 conversas precisam de você"

Isso comunica o painel ADM sem precisar mostrar o painel inteiro logo no começo.

### Avatares flutuantes

Na referência existem clientes representados por iniciais. Podemos preservar isso e representar diferentes tipos de lead:

- MR, Marina
- JO, João
- CL, Carla

Eles podem aparecer como conversas simultâneas sendo atendidas.

### Quatro cards de números

Na referência, os números animam do zero até o valor final. Para o chatbot, não devemos inventar métricas comerciais antes do piloto gerar dados reais.

Até existir baseline, usar números de produto verificáveis:

- "24h" atendimento disponível
- "4" tipos de entrada: texto, áudio, imagem e documento
- "1" vendedor especializado por empresa
- "0" respostas simultâneas quando o humano assume

Depois dos pilotos, substituir por métricas reais de conversão, tempo de resposta e quantidade de atendimentos.

## 2. Produto

### Cabeçalho

Etiqueta: "Produto"

Título proposto:

"Atende como gente. Vende como quem conhece seu negócio."

Subtítulo:

"O bot aprende o jeito da sua empresa trabalhar e conduz cada conversa até o próximo passo certo."

### Card 1

Título:
"Atende no WhatsApp"

Complemento em baixa opacidade:
"sem fazer o cliente esperar"

Descrição:
"Texto, áudio, imagem ou documento. O cliente fala normalmente e o bot mantém a conversa."

Demonstração interna:

Cliente: "Quanto fica para reformar esse sofá?"
Bot: "Consigo te ajudar. Me manda uma foto dele e, se souber, a medida aproximada."

### Card 2

Título:
"Entende e qualifica"

Complemento:
"sem formulário"

Descrição:
"Enquanto conversa, identifica intenção, registra contexto e separa leads frios, mornos e quentes."

Demonstração interna:

- Temperatura: Quente
- Sinal: quer orçamento
- Prazo: esta semana
- Próxima ação: concluir dados do orçamento

### Card 3

Título:
"Te chama na hora certa"

Complemento:
"e fica em silêncio quando você assume"

Descrição:
"Preço especial, pagamento, exceção ou decisão humana chegam para a equipe. O bot espera a ação e depois continua quando permitido."

Demonstração interna:

- Orçamento precisa de aprovação
- Comprovante Pix recebido
- Humano assumiu a conversa

Esse card deve usar a cor de destaque, igual ao terceiro card da referência.

## 3. Resultados e histórias

A referência usa depoimentos em cartões escuros grandes e alternados.

A LP do chatbot deve manter exatamente esse modelo, mas só publicar depoimentos reais.

Enquanto os pilotos ainda não gerarem depoimentos aprovados, usar uma destas duas abordagens:

1. esconder a seção em produção;
2. usar "Cenários de uso" claramente identificados como exemplos, nunca como depoimentos reais.

Quando houver pilotos:

- nome da empresa;
- segmento;
- frase forte;
- depoimento curto;
- chips como "WhatsApp", "Orçamento", "Leads", "Atendimento";
- métrica real quando houver, por exemplo tempo médio até primeira resposta.

Não inventar nomes, avaliações, volume de clientes ou taxa de conversão.

## 4. Diagnóstico interativo

Esta é uma das partes mais úteis para nossa LP.

Na referência, o visitante responde um pequeno questionário. Para o chatbot, isso pode se tornar um qualificador de lead e uma mini demonstração do produto.

### Título

"Quanto atendimento você perde hoje?"

Subtítulo:
"Responda algumas perguntas e veja onde um vendedor virtual pode tirar trabalho da sua equipe."

### Pergunta 1

"O que mais pesa no seu WhatsApp hoje?"

Opções:

- demoro para responder;
- perco mensagens;
- respondo as mesmas dúvidas o dia inteiro;
- faço orçamento manualmente;
- não sei quais clientes estão realmente interessados;
- minha equipe se perde entre conversas.

### Pergunta 2

"Quantas pessoas atendem clientes hoje?"

### Pergunta 3

"Seu produto ou serviço tem preço fixo?"

- sim;
- depende do caso;
- os dois.

### Pergunta 4

"O que você gostaria que o bot fizesse sozinho?"

- responder dúvidas;
- recomendar;
- qualificar;
- preparar orçamento;
- cobrar Pix;
- tudo isso.

### Resultado

O resultado deve montar um pequeno diagnóstico personalizado e CTA para demonstração.

Exemplo:

"Seu maior ganho provavelmente viria de atendimento imediato + pré-orçamento. O bot pode coletar os dados enquanto sua equipe só entra quando precisa decidir preço ou fechar uma exceção."

CTA:
"Quero ver isso na minha empresa"

Não apresentar economia ou aumento percentual sem dados que sustentem a afirmação.

## 5. Segurança e controle

A referência tem quatro blocos de confiança. No chatbot, adaptar para as preocupações reais do contratante.

### Título

"A IA atende. Sua empresa continua no controle."

Subtítulo:
"O bot usa informações aprovadas, respeita permissões e chama uma pessoa quando a decisão não deve ser automática."

### Card 1

"Não inventa preço"

Usa preço aprovado. Quando o serviço exige orçamento humano, coleta os dados e pede aprovação.

### Card 2

"Humano assume de verdade"

Quando alguém da equipe assume a conversa, a IA fica silenciosa. Não existem duas respostas concorrendo.

### Card 3

"Dados separados por empresa"

Memória, Playbook e conhecimento de um cliente nunca atravessam para outro tenant.

### Card 4

"Privacidade e histórico"

O produto aplica minimização, retenção definida e trilha de auditoria para ações críticas.

### Faixa contínua de confiança

No lugar da marquee de segurança da referência:

- Playbook aprovado
- Handoff humano
- Histórico de ações
- Dados isolados
- LGPD
- Permissões por equipe

## 6. Planos

A estrutura de cartões e alternância mensal/anual pode ser copiada quando a precificação estiver fechada.

Como os preços do Modelo Chat Bot ainda não estão aprovados no repositório, não devemos inventar planos ou valores agora.

Enquanto isso, a seção pode ser usada como "Como contratamos" ou ficar escondida.

Sugestão provisória:

### Piloto

Para primeiras empresas selecionadas.

Inclui:

- especialização do Playbook;
- atendimento via WhatsApp;
- qualificação de leads;
- orçamento assistido;
- painel/avisos conforme estágio disponível.

CTA: "Quero participar do piloto"

Depois que custos de Meta, IA, Supabase, VPS e suporte forem validados, transformar a mesma UI em cards de planos reais.

## 7. FAQ

Manter o mesmo accordion.

Perguntas iniciais recomendadas:

1. O bot responde no meu próprio WhatsApp?
2. Ele consegue falar como minha empresa fala?
3. Como ele aprende meus produtos e serviços?
4. E se ele não souber responder?
5. Ele pode passar preço sozinho?
6. Como funciona quando o orçamento depende de mim?
7. O bot consegue entender áudio e foto?
8. O que acontece quando eu assumo uma conversa?
9. Ele consegue cobrar Pix?
10. O comprovante confirma o pagamento automaticamente?
11. Como ele separa lead frio, morno e quente?
12. Minha equipe pode ter permissões diferentes?
13. Os dados dos meus clientes ficam seguros?
14. Quanto tempo leva para colocar meu bot no ar?
15. Posso mudar informações do bot depois?

As respostas devem refletir apenas capacidades já aprovadas ou claramente marcadas como futuras.

## 8. Footer

Manter a organização visual da referência.

Blocos sugeridos:

Produto
- Como funciona
- Recursos
- Segurança
- Planos

Empresa
- Sobre
- Contato
- Privacidade
- Termos

CTA final:
"Seu cliente não precisa esperar você terminar o que está fazendo para ser atendido."

Botão:
"Quero ver funcionando"

## Jornada comercial da página

A ordem atual da Mimu funciona porque cada seção responde uma objeção diferente.

Para o chatbot, a sequência deve contar esta história:

1. você está ocupado e o cliente chama;
2. o bot responde imediatamente;
3. o bot entende o que o cliente quer;
4. ele conduz e qualifica a conversa;
5. quando falta preço ou decisão, chama a equipe;
6. depois da aprovação, volta a vender;
7. quando o pagamento é confirmado, entrega o cliente ao humano;
8. o contratante mantém controle e rastreabilidade;
9. visitante responde um diagnóstico;
10. CTA para demonstração.

## Funcionalidades reais do produto que devem aparecer visualmente

Com base no repositório atual:

- atendimento imediato no WhatsApp;
- linguagem natural;
- memória de conversa e oportunidade;
- Next Best Action;
- tratamento de objeções com AICRA;
- qualificação dinâmica frio/morno/quente;
- recomendação de produto/serviço;
- texto, áudio, imagem e documento como entradas;
- Playbook Comercial por empresa;
- preço fixo aprovado;
- orçamento com aprovação humana;
- ADM informa valor e devolve para IA;
- takeover humano com IA silenciosa;
- cobrança Pix quando autorizada;
- comprovante encaminhado para verificação humana;
- marcação de WON após confirmação;
- cliente entregue ao atendimento humano no pós-pagamento;
- memória e dados isolados por tenant;
- permissões de equipe conforme produto evoluir;
- notificações para ações que exigem humano.

## O que não deve ser prometido na LP agora

- taxa de aumento de vendas sem baseline;
- quantidade de empresas usando o produto sem dado real;
- depoimentos inventados;
- disponibilidade de funções ainda não implementadas como se já estivessem prontas;
- preço mensal ainda não decidido;
- confirmação automática de Pix por imagem de comprovante;
- follow-up comercial automático por padrão;
- fine-tuning automático;
- aprendizado autônomo em produção sem revisão humana.

## Implementação técnica sugerida

A página de referência aparenta usar React com build moderno e utilitários de estilo no padrão Tailwind. A LP do chatbot pode seguir stack equivalente.

### Componentes

- `SplashIntro`
- `FloatingHeader`
- `HeroSalesAgent`
- `PhoneConversationMockup`
- `FloatingLeadCard`
- `AnimatedMetric`
- `ProductCards`
- `StoriesSection`
- `BusinessDiagnosis`
- `TrustSection`
- `PlansSection`
- `FaqAccordion`
- `Footer`

### Animação

Priorizar CSS e IntersectionObserver para animações simples.

- loader com clip-path;
- reveal de palavras;
- translate + opacity no scroll;
- hero float por keyframes;
- parallax leve com pointer/scroll;
- contadores animados somente para números reais;
- accordion com altura e opacidade;
- marquee contínua na faixa de confiança.

Framer Motion só deve entrar se simplificar bastante a implementação sem aumentar peso de forma desnecessária.

### Performance

A referência pré-carrega o asset principal do hero. A nossa também deve:

- pré-carregar o frame/mockup principal;
- converter imagens para AVIF/WebP;
- evitar vídeo pesado acima da dobra;
- usar animações em `transform` e `opacity`;
- respeitar `prefers-reduced-motion`;
- manter conteúdo essencial renderizado no HTML para SEO quando possível.

### SEO

Criar:

- title e meta description próprios;
- canonical;
- Open Graph;
- imagem OG;
- Organization;
- WebSite;
- SoftwareApplication ou Service conforme posicionamento final;
- FAQPage somente se o conteúdo e as diretrizes vigentes permitirem;
- páginas de privacidade e termos.

## Recomendação de direção

A melhor adaptação não é simplesmente trocar "Mimu" por "chatbot" nos textos.

Devemos copiar a mecânica de apresentação da Mimu e fazer cada elemento demonstrar uma etapa real da venda pelo WhatsApp. O telefone do hero precisa parecer uma conversa viva. Os cards ao redor devem mostrar o que o dono recebe enquanto o bot atende. A seção de produto precisa mostrar comportamento do vendedor. O diagnóstico deve qualificar o visitante e transformar a própria LP em uma amostra do raciocínio do produto.

Assim a página mantém exatamente o que funciona na referência, mas passa a vender uma ideia muito mais específica: o dono não precisa escolher entre trabalhar e responder o WhatsApp. O bot atende primeiro, conduz a venda e chama a pessoa certa somente quando precisa.

## Próximo passo recomendado

Criar a especificação visual da LP em cima desta estrutura, definindo:

1. nome e identidade visual usada no lançamento;
2. headline final;
3. roteiro exato das conversas do hero;
4. conteúdo dos três cards de produto;
5. perguntas e lógica do diagnóstico;
6. CTA comercial real;
7. quais funções estarão publicamente marcadas como disponíveis no piloto;
8. wireframe desktop e mobile;
9. implementação fiel ao comportamento da página de referência.

## Reauditoria 27/08/2026 — paridade direta aprovada

A landing publicada da Mimu foi auditada novamente diretamente do HTML, CSS e JavaScript em `https://mimu.up.railway.app/`.

O direcionamento anterior de usar a Mimu apenas como referência foi substituído por uma decisão mais rígida: a landing do Modelo Chat Bot deve reutilizar a mesma estrutura, sequência de seções, composição espacial e linguagem de animação da Mimu, trocando apenas o conteúdo do produto.

### Ordem confirmada da Mimu atual

1. loader + header flutuante em pill;
2. hero centralizado com prova, headline por palavras, CTA e composição de telefone com parallax;
3. quatro métricas;
4. `Produto` com três cards grandes;
5. cards escuros alternados de histórias/depoimentos;
6. diagnóstico interativo em layout dividido;
7. segurança em grid 2x2 + marquee;
8. preços com seletor mensal/anual e três cards;
9. FAQ em accordion;
10. footer.

A implementação do chatbot não deve adicionar sessões top-level entre esses blocos.

### Tokens observados na versão atual

- fundo: `#0a0a0a`;
- superfície: `#111`;
- borda: `#222`;
- destaque: `#ccff00`;
- texto principal: branco;
- texto secundário: `#888`;
- verde: `#2dbe8c`;
- âmbar: `#f4a653`;
- fonte principal: Geist;
- fonte mono: Geist Mono.

### Timings observados e preservados

- loader com saída por `clip-path` em aproximadamente 640 ms;
- palavra por palavra em aproximadamente 500 ms com stagger de 50 ms;
- cards em 600–700 ms;
- notificações com spring em 380–450 ms;
- morph do header em aproximadamente 400 ms;
- `hero-float` contínuo;
- marquee contínuo;
- accordion em aproximadamente 400 ms.

Na landing do chatbot, os reveals têm uma diferença intencional aprovada: a classe visível é removida ao sair da viewport, permitindo que as animações sejam vistas novamente quando o visitante volta pelo scroll.
