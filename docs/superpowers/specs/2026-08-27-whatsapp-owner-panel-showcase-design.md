# WhatsApp + Owner Panel Showcase Design

## Goal

Refinar a landing do Modelo Chat Bot para que o hero não invada outras seções, transforme o celular em um mockup de WhatsApp realmente animado e adicione uma seção própria para demonstrar o Painel do Proprietário.

## Contexto aprovado

- A landing continua baseada na estrutura e linguagem de animação da Mimu.
- A paleta menta aprovada permanece como fonte visual principal.
- O mockup atual do telefone está interferindo visualmente nas métricas porque usa posicionamento absoluto dentro de um palco com altura fixa.
- O usuário quer uma conversa da tapeçaria como exemplo do fluxo comercial.
- O usuário quer uma seção separada para o Painel do Proprietário, baseada na imagem de referência anexada.
- A imagem anexada não está montada no filesystem do Gatee e não existe no repositório. Portanto, o painel será reconstruído em HTML/CSS com base na referência visual, em vez de usar uma screenshot estática.

## 1. Hero e mockup do WhatsApp

### Correção estrutural

O telefone deixa de depender de uma altura fixa insuficiente. O `hero-stage` passa a reservar espaço real para todo o mockup e seus overlays, garantindo que:

- o telefone nunca invada a faixa das quatro métricas;
- os cards flutuantes permaneçam presos ao hero;
- desktop, tablet e mobile respeitem o fluxo vertical;
- o fim do hero seja determinado pelo conteúdo, não por sobreposição visual.

### Conversa de tapeçaria

O mockup será construído em HTML/CSS e usará um fluxo coerente com o Playbook da Robinson & Robinson:

1. cliente pergunta sobre reforma de sofá;
2. bot confirma que realiza o serviço e pede fotos;
3. cliente envia três fotos simuladas;
4. bot pergunta tecido/cor e preferência;
5. cliente responde que quer trocar por suede cinza;
6. bot pede medida aproximada;
7. cliente informa largura/altura/profundidade;
8. bot informa que já tem o necessário para preparar o orçamento e que o valor será confirmado antes de ser enviado.

A IA não inventa preço.

### Animação

Quando o mockup entra na viewport:

- header do WhatsApp aparece;
- mensagens surgem uma a uma;
- indicador `digitando...` aparece entre respostas do bot;
- fotos simuladas entram em stagger;
- ticks/horários aparecem junto das mensagens;
- ao sair da viewport, a cena volta ao estado inicial;
- ao retornar pelo scroll, a conversa executa novamente.

`prefers-reduced-motion` mostra o estado final imediatamente.

## 2. Seção Painel do Proprietário

### Posição

A nova seção entra logo depois de `Produto` e antes de `Cenários reais do fluxo`.

O pedido explícito do usuário por esta seção passa a ser uma exceção intencional à paridade top-level anterior com a Mimu.

### Estrutura

Layout dividido em desktop:

- esquerda: eyebrow, headline curta, explicação e quatro benefícios;
- direita: mockup animado do painel reconstruído em HTML/CSS.

No mobile, texto vem antes e painel ocupa toda a largura disponível.

### Copy

Eyebrow: `Painel do Proprietário`

Headline: `Quando precisa de você, o painel organiza tudo.`

Resumo: o proprietário vê apenas o que importa para agir: orçamento aguardando valor, pagamento para confirmar, atendimento humano e leads quentes sem próximo passo.

Benefícios:

- conversas e tarefas em um só lugar;
- aprovação rápida de orçamentos e pagamentos;
- leads prioritários com motivo e próxima ação;
- assumir conversa ou devolver para IA.

## 3. Mockup do painel

O mockup será uma miniatura funcional inspirada na referência anexada, não um painel administrativo completo.

Elementos visuais:

- sidebar escura com `Hoje`, `Conversas`, `Oportunidades`, `Clientes`, `Métricas`, `Configurações`;
- quatro cards superiores: orçamento, pagamento, humano, lead quente;
- resumo com conversas, oportunidades, orçamentos e vendas;
- lista de conversas à esquerda;
- conversa selecionada ao centro;
- resumo do lead à direita;
- faixa inferior simplificada com orçamento, pagamento e funil.

### Animação

Quando a seção entra na viewport:

1. moldura do painel sobe e ganha opacidade;
2. cards superiores acendem em sequência;
3. conversa `João Silva` fica selecionada;
4. mensagem de cliente e resposta do bot entram;
5. card `Lead quente` recebe pulso coral apenas como semântica;
6. `Orçamento aguardando valor` recebe contorno menta;
7. botão `Assumir conversa` recebe brilho menta;
8. a animação reinicia ao sair e reentrar na viewport.

Não haverá automação fake de clique ou ações que pareçam operar dados reais.

## 4. Paleta

Preservar exatamente a paleta já aprovada:

- `#0A0A0A` fundo;
- `#0C0C0C` faixas;
- `#0F0F0F` / `#101010` cartões;
- `#141414` moldura/input;
- `#F2F1ED` texto principal;
- `#9C9C95` parágrafos;
- `#8B8B85` apoio;
- `#6B6B66` rodapé;
- `#8CF2B4` acento;
- `#B6F8CE` hover;
- `#5FE0A0` progresso;
- `#1F3A2C` mensagem enviada;
- `#FF6B4A` lead quente;
- `#8CF2B4` lead morno nesta landing sem amarelo visual;
- `#6EA8FF` lead frio.

## 5. Acessibilidade e responsividade

- mockups serão decorativos ou terão `aria-label` resumido, sem expor dezenas de controles falsos ao leitor de tela;
- nenhum texto essencial dependerá da animação;
- `prefers-reduced-motion` continuará sendo respeitado;
- não haverá overflow horizontal em 320 px+;
- telefone e painel nunca poderão sobrepor a seção seguinte.

## 6. Testes

Adicionar contratos para verificar:

- nova ordem top-level inclui `painel` depois de `produto`;
- hero possui conversa animada com pelo menos oito passos/mensagens/fotos;
- nenhuma mensagem inventa preço;
- mockup do painel contém os quatro estados prioritários;
- painel possui classes de animação/replay;
- hero usa containment/reserva de altura sem sobreposição nas métricas;
- paleta continua sem amarelo/lime legado;
- todos os testes anteriores continuam verdes.
