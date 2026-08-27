# Landing page V1

Landing comercial da Pulso usando a landing atual da Mimu como template direto de estrutura, ritmo visual e animações, com conteúdo adaptado para o vendedor virtual no WhatsApp.

A V1 é estática e não precisa instalar dependências.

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

- identidade Pulso baseada na matriz aprovada: wordmark escrito sempre sem o ícone do app ao lado; símbolo `P` com robô reservado a favicon, loader, notificações, estados e outros usos iconográficos;
- loader e header flutuante equivalentes à estrutura da Mimu;
- hero centralizado com mockup de WhatsApp em HTML/CSS, conversa de tapeçaria animada passo a passo, avatares, cards e parallax;
- hero com reserva própria de espaço para impedir o celular de invadir métricas ou a seção seguinte;
- seção dedicada do Painel do Proprietário, reconstruída em HTML/CSS com KPIs, conversas, lead, orçamento e ações animadas;
- quatro métricas factuais;
- Produto com três cards grandes;
- seção de exemplos usando o mesmo layout alternado das histórias da Mimu, sem depoimentos inventados;
- diagnóstico interativo em quatro perguntas;
- Segurança em grid 2x2 e marquee;
- seção de modalidades usando o layout de preços da Mimu, sem preço inventado;
- FAQ acessível em accordion;
- tema claro/escuro com preferência salva;
- animações de entrada, conversa e painel que reiniciam quando a seção sai e volta à viewport;
- layout responsivo;
- nenhuma precificação, prova social ou métrica comercial inventada.
