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
```

## Estrutura desta versão

- identidade Pulso baseada na matriz aprovada: wordmark escrito sem o ícone do app ao lado; símbolo `P` com robô reservado a favicon, loader, notificações e estados;
- hero com mockup de WhatsApp em HTML/CSS e jornada comercial animada do primeiro oi até o pagamento confirmado;
- Produto com três cards: conversa natural, avanço comercial e chamada da equipe quando necessário;
- Painel do Proprietário reconstruído em HTML/CSS, priorizando decisões, contexto pronto, orçamento, pagamento e atendimento humano;
- seção `Na prática, o que muda` com quatro situações de uso, sem avaliações ou depoimentos simulados;
- Diagnóstico rápido em quatro perguntas, com recomendação baseada nas respostas e mensagem contextual para WhatsApp;
- Segurança em quatro cards, com limites claros da Pulso e confirmação humana de pagamento;
- `Como começar` em quatro etapas, substituindo a antiga tabela provisória de planos; preço aparece apenas como `Valor sob consulta`;
- FAQ acessível com nove perguntas aprovadas;
- CTA final para WhatsApp com mensagem pré-preenchida;
- tema claro/escuro com preferência salva;
- animações de entrada, conversa e painel que reiniciam quando a seção sai e volta à viewport;
- layout responsivo para desktop e mobile;
- nenhuma precificação, prova social, desconto, urgência ou métrica comercial inventada.

## WhatsApp comercial

Os CTAs usam a mensagem aprovada e o número comercial oficial da Pulso, `+55 13 99159-7588`, configurado em `data-whatsapp-number="5513991597588"` no `<body>`. O JavaScript reaproveita esse valor tanto nos CTAs gerais quanto no contato que leva o contexto do Diagnóstico rápido.
