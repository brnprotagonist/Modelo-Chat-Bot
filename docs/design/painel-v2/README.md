# Protótipo do painel v2

Protótipo navegável do painel da empresa aprovado como referência visual (issue #380).
HTML, CSS e JavaScript estáticos, sem biblioteca de UI, sem CDN e sem build. Todos os
dados são de uma empresa fictícia de teste (Robinson & Robinson); nenhum cliente real
aparece aqui.

## Como abrir

Dê dois cliques em `docs/design/painel-v2/index.html`. O protótipo abre no navegador
por `file://` e todas as referências são relativas.

## Telas

| Tela               | Caminho na interface | O que mostra                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hoje**           | menu lateral / barra | Métricas do período (conversas, vendas em _Comprou_, conversão, resposta da IA, resposta humana, pendências abertas) com filtro _Hoje / 7 dias / 30 dias_; abaixo, _O que precisa de você agora_ e o resumo do funil por Etapa.                                                                                                                             |
| **Conversas**      | menu lateral / barra | Três painéis: lista, conversa e detalhes do cliente. Laterais recolhíveis por botão e pelos atalhos `[` e `]`. O estado da conversa alterna com animação entre _IA atendendo_, _Pendência aberta_ e _Você está atendendo_ (contagem de 12 min). **Não existe caixa de envio nem botão de assumir/devolver**: o dono responde pelo app do WhatsApp Business. |
| **Meu Assistente** | menu lateral / barra | Largura total, entrevista com pergunta realista, exemplo com **Usar como base**, rascunho que salva sozinho (_Salvo há 2 s_), teste com cara de WhatsApp (balões, horário e _digitando…_) e **Publicar** com confirmação. No celular, entrevista e teste viram abas.                                                                                        |

O menu lateral também mostra a lista fixa **Primeiros passos** com barra de progresso.
Ao confirmar a publicação, a barra avança e a lista comemora.

## Estados do protótipo

O botão **Estados** (canto inferior esquerdo) abre o seletor:

- **Normal** — tela completa, estado de repouso;
- **Estado vazio** — vazio que ensina, específico da tela aberta;
- **Carregando** — esqueleto de carregamento (resolve sozinho em 2,6 s);
- **Erro** — erro honesto com **Tentar de novo**;
- **Menu recolhido** — menu lateral só com ícones (desktop);
- **Tour guiado** — um destaque de tour por tela, com **Pular** e **Entendi**.

O tour também abre pelo botão **Ver tour** em Meu Assistente ou pela tecla `?`.
`Esc` fecha tour, gaveta e o seletor de estados.

## Interações para revisar

- **Navegação**: menu lateral no computador; barra inferior no celular (≤ 768 px),
  com o item **Menu** abrindo a gaveta e a lista Primeiros passos.
- **Conversas**: recolha a lista com `[` e os detalhes com `]`; o mesmo vale pelos
  botões nas bordas dos painéis. Use **Avançar estado** para ver a transição animada
  do estado da conversa. Selecione outra conversa na lista para trocar mensagens e
  contexto.
- **Meu Assistente**: edite a resposta e veja _Salvando…_ → _Salvo há 2 s_;
  **Usar como base** aplica o exemplo; no teste, envie uma pergunta e veja
  _digitando…_ antes da resposta; **Publicar** abre a confirmação e dispara a
  comemoração dos Primeiros passos.
- **Celular**: em Conversas, toque em uma conversa para abrir o painel do chat e use
  a seta para voltar; **Detalhes** abre a gaveta do cliente.
- **Movimento reduzido**: com `prefers-reduced-motion`, as animações são desligadas.

## Prints

Os seis prints ficam em `prints/`, em 1440 px e 390 px:

- `prints/hoje-1440.png` e `prints/hoje-390.png`
- `prints/conversas-1440.png` e `prints/conversas-390.png`
- `prints/assistente-1440.png` e `prints/assistente-390.png`

Para regravar:

```bash
pnpm exec playwright install chromium
node docs/design/painel-v2/shots.mjs
```

O script usa `@playwright/test` já instalado no repositório, abre o protótipo por
`file://`, confere que não há rolagem horizontal em cada largura e grava os PNGs.
`?print=1` na URL esconde o seletor de Estados e mantém a barra inferior no rodapé
da imagem.

## Conferência automática

`node docs/design/painel-v2/verify.mjs` percorre o protótipo em 1440 px e 390 px e
verifica navegação, três painéis, atalhos `[` e `]`, ausência de caixa de envio,
troca animada do estado da conversa, autosave, **Usar como base**, teste com
_digitando…_, confirmação de publicação, comemoração dos Primeiros passos, os quatro
estados do seletor, o tour e a gaveta do celular.

## Arquivos

- `index.html` — telas, menu, checklist, diálogo de publicação e tour;
- `styles.css` — tokens de marca (roxo `#6e58a8`, verde de apoio, fonte do painel) e
  layout responsivo em largura total;
- `app.js` — navegação, atalhos, animações, autosave, teste e estados;
- `assets/` — logo atual copiado de `apps/web/public/`;
- `shots.mjs` — gerador dos prints;
- `verify.mjs` — conferência de interação e de rolagem horizontal.

Sem modo escuro, sem tela de Perfil/CRM e sem administração da plataforma: ficam fora
do escopo desta aprovação.
