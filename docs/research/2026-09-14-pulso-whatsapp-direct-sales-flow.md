# Pesquisa — Pulso WhatsApp mais curto, direto e orientado à venda

Data: 14/09/2026
Status: pesquisa e proposta de direção; não altera produção por si só.

## Contexto do feedback

O feedback real de uso apontou quatro problemas no Pulso Demo atual:

1. o bot fala demais para uma conversa de WhatsApp;
2. ele continua fazendo descoberta mesmo depois de já entender o suficiente para mostrar valor;
3. a abertura guiada atual ocupa três mensagens e termina em botões, aumentando a sensação de fluxo roteirizado;
4. a experiência precisa servir tanto para apresentar a Pulso quanto para suporte e controle de clientes existentes, sem transformar todo contato em uma sequência de venda.

A captura recebida também mostra uma bolha final com texto parecido com `intent ... nope`. Isso parece conteúdo interno escapando para o cliente e deve ser tratado como bug separado da mudança de copy.

## Conclusão

A melhor direção não é tornar o bot mais insistente. É torná-lo mais decidido.

O comportamento recomendado para o Pulso Demo passa a ser:

```text
DOR DO CLIENTE
→ RESPOSTA DIRETA
→ COMO A PULSO RESOLVE
→ PRÓXIMO PASSO
```

Perguntas deixam de ser o padrão. O bot só pergunta quando falta uma informação que realmente bloqueia a resposta ou o próximo passo.

Na prática, a Pulso deve ser agressiva na direção da conversa e econômica no texto.

## O que a pesquisa confirma

### Meta: menos introdução e mais utilidade

A documentação atual da WhatsApp Business Platform descreve mensagens de texto como corpo de texto com preview de link opcional. Nas próprias diretrizes de qualidade para mensagens, a Meta recomenda:

- tornar a mensagem personalizada e útil;
- evitar mensagens abertas de boas-vindas ou introdução;
- evitar excesso de mensagens;
- otimizar conteúdo e tamanho.

Fonte oficial:

- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages

Isso combina diretamente com o feedback recebido. A abertura não precisa explicar a empresa inteira antes de descobrir o que a pessoa quer.

### SPIN: perguntas de situação em excesso irritam

A Huthwaite, criadora do SPIN Selling, explica que perguntas de situação em excesso têm correlação negativa com sucesso e podem deixar o cliente impaciente, principalmente quando o vendedor pergunta algo que poderia saber sem interrogar.

Fonte oficial:

- https://www.huthwaiteinternational.com/blog/how-have-situation-questions-changed-in-spin-selling

Aplicação para a Pulso: descobrir apenas o que muda a solução. Não mapear operação, horário, volume, responsável, processo e regra interna antes de mostrar valor.

### Challenger: conduzir não significa falar mais

A Challenger descreve `Take Control` como conduzir o processo, discutir compromisso e mover o cliente para a próxima etapa. Também reforça `Teach` e `Tailor`, ou seja, mostrar uma direção relevante para aquele cliente.

Fonte oficial:

- https://challengerinc.com/challenger-selling-profiles/

Aplicação para a Pulso: depois de entender a dor, dizer o que faria e puxar o próximo passo. Não responder com um catálogo de recursos nem abrir outra rodada de perguntas sem necessidade.

## O que já existe no produto e está correto

Os documentos atuais do Motor já dizem:

- resolver antes de interrogar;
- fazer perguntas somente quando mudam diagnóstico, recomendação, qualificação ou próximo passo;
- respostas curtas por padrão;
- recomendar em vez de apenas listar;
- pedir ação quando houver intenção real.

O problema percebido não é a direção estratégica do Motor. É que o Pulso Demo ainda permite conversa mais longa do que o necessário e a abertura guiada atual reforça isso.

A versão `0.3-demo` já reduziu discovery para segmento + dor principal. O novo feedback pede mais um passo: quando a dor já estiver clara, a resposta deve ir direto para solução e encaminhamento, sem continuar qualificando por hábito.

## Novo modelo recomendado para o Pulso Demo

### Regra principal

> Responda e venda antes de perguntar. Pergunte somente quando não der para responder com segurança ou quando a informação mudar o próximo passo.

### Estrutura padrão por turno

Preferência:

```text
1 bolha curta
```

Quando separar melhorar a leitura:

```text
bolha 1: resposta ou solução
bolha 2: próximo passo
```

Uma terceira bolha fica reservada para explicação solicitada pelo usuário ou caso tecnicamente necessário.

Como meta inicial de produto, vale testar:

- 1 ou 2 bolhas na maior parte das conversas;
- até cerca de 300 caracteres no total por turno normal;
- no máximo uma pergunta por turno;
- zero perguntas sempre que o contexto já for suficiente.

Esses números são limites de experimento, não uma verdade universal. Devem entrar em evals e ser ajustados com conversas reais.

## Abertura nova recomendada

A abertura atual manda três mensagens e três botões. O feedback pede remover os botões e reduzir a introdução.

Sugestão principal em duas bolhas:

> Oi! Aqui é a Pulso 👋 A gente monta um vendedor inteligente pro WhatsApp da sua empresa, com as regras e informações do seu negócio.

> Me fala a principal dor do seu atendimento e o que você quer resolver. Eu te digo direto se a Pulso consegue fazer e como.\nhttps://pulso-ewb.pages.dev/

Versão ainda mais curta:

> Oi! Aqui é a Pulso 👋 Me fala a principal dor do seu WhatsApp e o que você queria que acontecesse no lugar. Eu te digo direto se a Pulso resolve e como.

> https://pulso-ewb.pages.dev/

A segunda versão demonstra melhor o produto porque não começa com uma apresentação comercial longa.

## Como o bot deve responder depois da dor

### Exemplo: corretora de imóveis

Cliente:

> Sou corretora e perco muito tempo respondendo as mesmas coisas e organizando quem quer cada imóvel.

Resposta desejada:

> Dá pra resolver. A Pulso pode fazer o primeiro atendimento, entender qual imóvel a pessoa procura e deixar pra você só o que realmente precisa da corretora.

> No seu caso, eu começaria exatamente por esse fluxo.

Não precisa perguntar volume de mensagens, horário, responsáveis, integrações ou etapas internas nesse momento. Isso pertence ao onboarding.

### Exemplo: pergunta sobre uma simulação

Cliente:

> Nessa situação, a Pulso conseguiria responder se o apartamento tem churrasqueira?

Resposta desejada:

> Sim. Se essa informação estiver cadastrada no Playbook da imobiliária, ela responde direto. Se não estiver confirmada, ela te chama em vez de inventar.

A resposta termina aí. Não precisa explicar em uma segunda mensagem como toda a arquitetura de conhecimento funciona.

## Três modos de conversa

O WhatsApp da Pulso não deve tratar todo mundo como novo lead.

### Prospect novo

Objetivo:

- entender a dor principal;
- mostrar como a Pulso resolve;
- levar para conversa humana ou proposta quando fizer sentido.

### Cliente existente / suporte

Objetivo:

- resolver o pedido;
- coletar só o que falta;
- encaminhar para humano quando necessário.

Nesse modo, não vender a Pulso de novo a cada mensagem.

### Pessoa testando a demonstração

Objetivo:

- responder ao cenário como demonstração;
- mostrar o comportamento do produto;
- evitar explicar demais o próprio sistema.

A melhor demonstração é o bot fazendo, não o bot descrevendo o que faria.

## Explicar profundidade sem transformar a pré-venda em onboarding

O novo feedback acrescenta uma preocupação importante: uma conversa curta não pode fazer a Pulso parecer rasa. O interessado precisa perceber que existe profundidade por trás do atendimento, mas sem precisar responder dez perguntas para descobrir isso.

A solução recomendada é separar **demonstração de capacidade** de **configuração da capacidade**. Na pré-venda, o bot explica o que a Pulso pode fazer naquele cenário e cita o Playbook como o lugar onde as regras específicas serão definidas depois da contratação. Ele não coleta essas regras naquele momento.

Modelo de resposta para cenários mais específicos:

```text
1. dizer se a Pulso consegue ajudar;
2. dar um exemplo concreto aplicado ao negócio;
3. explicar em uma frase que regras, fontes e limites ficam definidos no Playbook;
4. só perguntar algo se a informação bloquear a resposta ou o próximo passo.
```

Exemplo para uma corretora que já possui os imóveis em um site:

> Dá pra usar seu site como ponto de partida para organizar as informações dos imóveis. Na implantação, a gente revisa isso com você e define no Playbook o que a Pulso pode responder, o que precisa confirmar e quando deve te chamar.

Isso mostra profundidade sem prometer que a Pulso já conhece o site, sem abrir uma entrevista sobre cada campo dos imóveis e sem transformar a demonstração em onboarding.

### Como falar do Playbook para um cliente

O termo pode aparecer, mas sempre com tradução simples. A pessoa não precisa conhecer a arquitetura do produto.

Forma curta recomendada:

> O Playbook é onde a gente deixa definidas as informações, regras e limites do seu atendimento. É isso que faz a Pulso responder como a sua empresa, e não como uma IA genérica.

Quando a pessoa trouxer um caso concreto, é melhor explicar o Playbook dentro do exemplo do que fazer uma apresentação abstrata.

Cliente:

> Tenho os imóveis cadastrados no meu site.

Resposta desejada:

> Isso ajuda bastante. O site pode entrar como material inicial da implantação. A gente valida as informações com você e coloca no Playbook o que a Pulso pode usar no atendimento.

Não afirmar que existe sincronização automática, crawler contínuo ou integração com qualquer sistema sem isso estar aprovado e implementado. O processo oficial atual permite pesquisa pública inicial e uso de materiais do contratante, mas somente informação validada vira conhecimento autorizado do bot.

### Regra de profundidade progressiva

A Pulso deve revelar profundidade conforme a dúvida do interessado, não despejar tudo na primeira resposta.

- dúvida simples: resposta simples;
- cenário específico: resposta concreta + uma frase sobre como o Playbook define aquele caso;
- dúvida sobre implantação: explicar fontes, regras e validação com um pouco mais de detalhe;
- dúvida técnica profunda: responder o que estiver aprovado e encaminhar para humano quando ultrapassar o Playbook da demonstração.

A conversa curta continua sendo a regra. O Playbook entra para provar que a personalização existe, não para iniciar a coleta de configuração antes da venda.

### Resposta de capacidade em três passos

Para perguntas do tipo "a Pulso consegue fazer X?", a forma padrão deve ser:

```text
SIM / NÃO / DEPENDE
→ COMO ISSO FUNCIONARIA NO CENÁRIO DELA
→ O QUE SERÁ DEFINIDO NO PLAYBOOK
```

Exemplo:

> Sim. A Pulso pode responder dúvidas sobre cada imóvel usando as informações aprovadas da sua empresa. No Playbook a gente define quais dados ela pode usar, quais precisam de confirmação e em quais casos ela chama você.

Esse formato responde a dúvida, mostra que existe uma camada real de configuração e encerra antes de virar interrogatório.

### Playbook como prova de profundidade, não como assunto principal

Na demonstração, o Playbook tem três funções comerciais:

- mostrar que a Pulso não é um chatbot genérico;
- explicar por que ela consegue se adaptar a negócios diferentes;
- deixar claro que informações sensíveis e exceções são definidas com a empresa antes de a IA responder sozinha.

O bot não deve listar todos os componentes do Playbook. Basta explicar o pedaço que responde à dúvida atual.

## Venda mais forte sem virar pressão

O termo “agressivo para venda” deve virar regras observáveis:

- toda resposta comercial deve chegar a uma direção;
- quando já houver fit, indicar o próximo passo em vez de abrir outra investigação;
- não terminar oportunidades claras com “qualquer dúvida estou à disposição”;
- não perguntar “quer saber mais?” quando já existe um passo melhor;
- quando o cliente disser a dor, responder com solução concreta antes de qualquer nova pergunta;
- quando a pessoa pedir contratação ou proposta, parar discovery e fazer handoff.

Isso é mais forte comercialmente do que usar texto longo, urgência ou insistência.

## Preview do site no WhatsApp

O código atual tem dois bloqueios claros para a imagem aparecer de forma confiável no link enviado pelo bot.

### 1. O sender desliga o preview

Hoje `apps/api/src/sales/meta.ts` envia:

```ts
text: { body, preview_url: false }
```

A documentação da Meta mostra mensagens de texto com preview opcional e exemplo com:

```json
"preview_url": true
```

Fonte oficial:

- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages

Portanto, para o site gerar preview no WhatsApp, esse envio precisa permitir preview quando a mensagem contém a URL da Pulso.

### 2. A landing não possui Open Graph completo

A landing atual tem `title`, `description` e favicon, mas não possui `og:title`, `og:type`, `og:image` e `og:url`.

O Open Graph Protocol define esses quatro campos como metadados básicos para representar uma página em previews sociais.

Fonte do protocolo:

- https://ogp.me/

Recomendação:

- adicionar `og:title`;
- adicionar `og:description`;
- adicionar `og:type=website`;
- adicionar `og:url` canônica;
- adicionar `og:image` absoluta em HTTPS;
- adicionar `og:image:alt`;
- usar uma imagem horizontal própria da Pulso, idealmente já presente no material da landing ou criada especificamente para compartilhamento.

O link pode ficar em uma segunda bolha separada da abertura. Isso deixa a primeira mensagem limpa e aumenta a chance de o preview ser percebido.

## Bug separado: possível vazamento de `intent`

A captura mostra uma última mensagem parecida com `intent ... nope` enviada pelo bot.

O schema interno possui campos como:

- `intent`;
- `commercial_stage`;
- `temperature`;
- `classification_reason`;
- `next_best_action`;
- `proposed_action`;
- `knowledge_status`.

O prompt já diz para não expor alguns jargões internos, e existe um eval de estilo para `lead`, `handoff`, `context pack`, `próxima ação`, `oportunidade` e `qualificação`. Porém `intent` e os nomes dos campos estruturados não fazem parte do bloqueio atual.

Recomendação para implementação:

- criar guard runtime para impedir `reply_parts` com nomes de campos internos;
- adicionar `intent`, `commercial_stage`, `temperature`, `classification_reason`, `next_best_action`, `proposed_action` e `knowledge_status` ao conjunto proibido de saída ao cliente;
- transformar o caso da captura em eval de regressão.

## Regra aprovada de retorno após 30 minutos

O feedback posterior fechou também o comportamento de inatividade. Se a Pulso enviou uma mensagem e o contato passa 30 minutos sem responder, aquela **sessão de atendimento** termina. Isso não significa perder a oportunidade e não dispara follow-up automático.

Quando o próprio contato voltar a escrever, a Pulso responde primeiro com uma retomada curta:

> Oii! Quer continuar de onde a gente parou ou é um assunto novo?

A implementação deve preservar o histórico e o resumo comercial. Se a pessoa quiser continuar, o Motor retoma o contexto anterior. Se disser que é um assunto novo, o próximo turno passa a tratar a nova necessidade sem obrigar a pessoa a repetir toda a conversa anterior.

A regra é inbound-only: o relógio de 30 minutos não autoriza a Pulso a mandar mensagem sozinha. Isso mantém a decisão anterior do MVP de não fazer reativação outbound.

## Mudanças de produto recomendadas

### Pulso Demo 0.5

Criar uma nova versão do Playbook com estas regras:

- dor + solução + próximo passo;
- discovery profundo proibido na pré-venda;
- pergunta somente se bloqueante;
- 1 bolha como padrão e 2 quando ajudar a leitura;
- parar de explicar recursos que o cliente não perguntou;
- separar modo prospect, suporte e demonstração;
- handoff assim que a pessoa pedir contratação/proposta ou quando a resposta depender de decisão comercial humana.

### Entry flow

Substituir as três mensagens com botões por uma abertura determinística de uma ou duas mensagens de texto.

Os botões `Quero contratar`, `Ver como funciona` e `Tirar dúvidas` deixam de aparecer na primeira entrada. A pessoa escreve livremente e o Motor infere a rota.

### Prompt do Motor

Adicionar instruções mais fortes:

```text
Mostre valor antes de investigar.
Se já souber a dor, responda com solução e direção.
Não faça pergunta só para manter a conversa.
Não explique como a Pulso funciona quando a própria resposta já demonstra isso.
Uma resposta sem pergunta é preferível a uma pergunta desnecessária.
```

### Evals novos

Adicionar cenários que falham se o bot:

- fizer duas ou mais perguntas sem necessidade;
- continuar discovery depois de segmento + dor estarem claros;
- explicar recursos não solicitados;
- passar de um limite de tamanho sem justificativa;
- mandar linguagem interna;
- responder a um pedido de suporte com pitch de vendas;
- mandar uma explicação sobre “como responderia” quando poderia simplesmente responder ao cenário.

## Métricas para validar a mudança

Durante o smoke controlado, acompanhar pelo menos:

- caracteres médios de resposta por turno;
- quantidade média de bolhas por turno;
- perguntas do bot por conversa;
- turnos até dor principal identificada;
- turnos até handoff/proposta;
- abandono depois da primeira mensagem;
- percentual de conversas em que o usuário precisa pedir “resume”, “fala menos” ou equivalente;
- casos de jargão interno ou campo estruturado vazando.

O objetivo não é maximizar número de mensagens. É chegar mais rápido a uma resposta útil e a um próximo passo comercial.

## Ordem de implementação sugerida

1. versionar Pulso Demo 0.5 com a nova regra de conversa;
2. simplificar o `ENTRY-FLOW.json` e remover os botões da abertura;
3. ativar preview de link somente quando houver URL e adicionar Open Graph à landing;
4. bloquear vazamento de campos internos em runtime;
5. adicionar evals baseados no feedback real da corretora e na captura recebida;
6. rodar testes automáticos;
7. fazer smoke apenas no contato allowlisted;
8. comparar a nova experiência com a versão atual antes de publicar para uso mais amplo.

## Fontes

- Meta, Service messages / Send messages: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- Huthwaite International, How have situation questions changed in SPIN Selling?: https://www.huthwaiteinternational.com/blog/how-have-situation-questions-changed-in-spin-selling
- Challenger, Challenger Selling Profiles: https://challengerinc.com/challenger-selling-profiles/
- Open Graph Protocol: https://ogp.me/
- Pesquisa anterior do repositório: `docs/research/2026-08-22-sales-engine-strategies.md`
- Motor atual: `docs/product/BOT-SKELETON.md` e `docs/product/SALES-ENGINE.md`
- Pulso Demo atual: `docs/clients/pulso-demo/PLAYBOOK.md` e `docs/clients/pulso-demo/ENTRY-FLOW.json`
