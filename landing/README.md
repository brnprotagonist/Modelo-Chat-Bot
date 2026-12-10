# Landing page V1

Landing comercial da Pulso usando a landing atual da Mimu como template direto de estrutura, ritmo visual e animações, com conteúdo adaptado para o vendedor virtual no WhatsApp.

A V1 é estática e não precisa instalar dependências.

## Publicação

Landing pública: `https://pulso-ewb.pages.dev/`

A hospedagem usa o projeto Cloudflare Pages `pulso`, por deploy direto da pasta `landing/`. Em 02/09/2026, o endereço público respondeu HTTP 200 e passou por smoke em Chromium nos viewports desktop e mobile. O GitHub Pages histórico não está habilitado e não deve ser tratado como endereço canônico.

## Abrir localmente

Na raiz do repositório:

```bash
python3 -m http.server 4173 -d landing
```

Depois abra `http://127.0.0.1:4173/` no navegador.

## Validar

```bash
node --check landing/app.js
node --test landing/tests/site.test.js
pnpm exec playwright test e2e/landing.spec.ts
```

O smoke Playwright sobe um servidor estático próprio, sem build e sem banco, e cobre 320, 390,
1280 e 1440 px: metadados, CTAs, FAQ por teclado, ausência de overflow horizontal e de erro de
console, e nenhuma animação sob `prefers-reduced-motion`.

## Estrutura desta versão

- tema claro único, com os tokens `--ui-*` do painel e Plus Jakarta Sans servida pela própria origem;
- identidade Pulso baseada na matriz aprovada: wordmark escrito sem o ícone do app ao lado; símbolo `P` com robô reservado a favicon e estados;
- header flutuante com menu recolhível no celular e CTAs para o cadastro real;
- hero com mockup de WhatsApp em HTML/CSS e duas conversas de exemplo, marcadas como ilustrativas;
- Produto com quatro blocos: conversa natural, avanço comercial e chamada da equipe quando necessário;
- Como funciona em quatro passos, com celular de exemplo e o cartão correspondente do painel;
- seção `Exemplo de conversa` com nome, serviço e horários fictícios declarados no próprio bloco;
- Diagnóstico rápido em quatro perguntas, com recomendação baseada nas respostas e mensagem contextual para WhatsApp;
- Segurança em quatro cards, com limites claros da Pulso e confirmação humana de pagamento;
- `Como começar` em três etapas, sem tabela de planos e sem preço;
- Funil de vendas com as cinco Etapas, sem nomes, valores ou conversas reais;
- Google Agenda com o aviso pré-conexão do app não verificado pelo Google;
- Dúvidas com dez perguntas aprovadas, abertas por botão (`aria-expanded`);
- CTA final para o cadastro;
- animações entre 140 e 220 ms, com `prefers-reduced-motion` desligando movimento;
- layout responsivo conferido em 320, 390, 1280 e 1440 px;
- nenhuma precificação, prova social, desconto, urgência ou métrica comercial inventada.

## WhatsApp comercial

Os CTAs usam a mensagem aprovada e o número comercial oficial da Pulso, `+55 13 99159-7588`, configurado em `data-whatsapp-number="5513991597588"` no `<body>`. O JavaScript reaproveita esse valor tanto nos CTAs gerais quanto no contato que leva o contexto do Diagnóstico rápido.
