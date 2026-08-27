# WhatsApp + Owner Panel Showcase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrigir a sobreposição do mockup de WhatsApp, animar uma conversa de tapeçaria e adicionar uma seção dedicada e animada para o Painel do Proprietário.

**Architecture:** Manter a stack estática atual (`landing/index.html`, `landing/styles.css`, `landing/app.js`) e estender apenas o DOM/CSS/JS já existentes. O telefone permanece um mockup HTML/CSS, mas passa a ter reserva real de espaço e uma timeline de conversa controlada por classes; o painel será reconstruído em HTML/CSS com animações declarativas acionadas pelo mesmo sistema de reveal/replay.

**Tech Stack:** HTML5, CSS, vanilla JavaScript, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-08-27-whatsapp-owner-panel-showcase-design.md`

## Global Constraints

- Sem novas dependências de runtime.
- Preservar a paleta menta aprovada e nenhum amarelo/lime legado.
- O telefone e seus overlays não podem invadir as métricas ou a seção seguinte.
- Conversa de tapeçaria não pode inventar preço.
- A nova seção `painel` entra depois de `produto` e antes de `depoimentos`.
- Animações reiniciam quando o usuário sai e volta à viewport.
- `prefers-reduced-motion` mostra o estado final.
- Não fazer merge do PR.

---

### Task 1: Contratos do hero e da nova seção

**Files:**
- Modify: `landing/tests/site.test.js`

**Interfaces:**
- Consumes: DOM de `landing/index.html`, CSS de `landing/styles.css`, comportamento de `landing/app.js`.
- Produces: contratos de regressão para ordem das seções, conversa animada, containment do hero e painel.

- [ ] **Step 1: Escrever testes que falham**

Adicionar asserts para:
- ordem `hero -> produto -> painel -> depoimentos -> diagnostico -> seguranca -> precos -> duvidas`;
- pelo menos 8 elementos com `data-chat-step` dentro do telefone;
- texto da conversa contendo `suede cinza`, `medida aproximada` e confirmação de preparação de orçamento sem valor monetário;
- `hero-stage` com classe de containment e CSS sem altura fixa que permita invasão;
- seção `painel` com quatro cards operacionais, lista de conversas, conversa selecionada, resumo do lead e `data-panel-step` para animação;
- ausência dos tons amarelos/lime legados.

- [ ] **Step 2: Rodar RED**

Run: `node --test landing/tests/site.test.js`

Expected: FAIL nos novos contratos porque a seção `painel`, timeline de chat e containment ainda não existem.

### Task 2: Corrigir o hero e montar a conversa da tapeçaria

**Files:**
- Modify: `landing/index.html`
- Modify: `landing/styles.css`

**Interfaces:**
- Produces: `.hero-stage-shell`, `[data-chat-sequence]`, `[data-chat-step]` e layout que reserva a altura completa do telefone.

- [ ] **Step 1: Reestruturar o hero**

Envolver o palco visual em um container que participa do fluxo e reservar `min-height`/padding inferior suficientes para o telefone e overlays, eliminando qualquer dependência de sobreposição com `metric-grid`.

- [ ] **Step 2: Substituir a conversa atual por timeline da tapeçaria**

Criar os passos:
1. cliente: `Oi, quero reformar meu sofá de 3 lugares.`;
2. bot: pede fotos;
3. grupo de três fotos simuladas;
4. cliente: quer tecido resistente em cinza;
5. bot: pergunta qual tecido/cor prefere;
6. cliente: `Suede cinza`;
7. bot: pede medida aproximada;
8. cliente: `Largura 2,00m...`;
9. bot: informa que vai preparar o orçamento e que o valor será confirmado antes do envio.

Cada passo recebe `data-chat-step` e atraso via `--chat-delay`.

- [ ] **Step 3: Estilizar timeline e indicador digitando**

Usar opacity/translate/scale e delays em CSS; fotos entram em stagger e o indicador digitando aparece antes das respostas do bot.

- [ ] **Step 4: Rodar testes**

Run: `node --test landing/tests/site.test.js`

Expected: contratos do hero/chat passam; painel ainda falha.

- [ ] **Step 5: Commit**

Commit: `feat: animate upholstery WhatsApp conversation`

### Task 3: Seção Painel do Proprietário

**Files:**
- Modify: `landing/index.html`
- Modify: `landing/styles.css`

**Interfaces:**
- Produces: `#painel`, `.owner-panel-mockup`, `[data-panel-step]` e os elementos visuais do dashboard.

- [ ] **Step 1: Adicionar copy da seção**

Eyebrow `Painel do Proprietário`, headline `Quando precisa de você, o painel organiza tudo.` e quatro benefícios aprovados no spec.

- [ ] **Step 2: Construir mockup HTML/CSS**

Recriar a referência com:
- sidebar;
- quatro cards operacionais;
- resumo de conversas/oportunidades/orçamentos/vendas;
- lista de conversas;
- chat selecionado;
- lead detail;
- faixa inferior de orçamento/pagamento/funil.

- [ ] **Step 3: Adicionar estados animáveis**

Aplicar `data-panel-step` nos cards, lead selecionado, chat, orçamento e CTA `Assumir conversa`, com delays em CSS.

- [ ] **Step 4: Rodar testes**

Run: `node --test landing/tests/site.test.js`

Expected: todos os contratos estruturais passam.

- [ ] **Step 5: Commit**

Commit: `feat: add animated owner panel showcase`

### Task 4: Replay das timelines e reduced motion

**Files:**
- Modify: `landing/app.js`
- Modify: `landing/styles.css`
- Modify: `landing/tests/site.test.js`

**Interfaces:**
- `initSequenceReplay(selector, activeClass)` observa `[data-chat-sequence]` e `[data-panel-sequence]`.
- Produces: `.is-playing` no container ao entrar na viewport e remove ao sair.

- [ ] **Step 1: Escrever teste RED**

Assert que `app.js` contém observer para `data-chat-sequence`/`data-panel-sequence` e usa `classList.toggle('is-playing', entry.isIntersecting)` sem `unobserve`.

- [ ] **Step 2: Implementar o menor helper**

Usar um único `IntersectionObserver` para ambos os containers e respeitar `reducedMotion` adicionando `is-playing` imediatamente.

- [ ] **Step 3: Rodar sintaxe e testes**

Run:
- `node --check landing/app.js`
- `node --test landing/tests/site.test.js`

Expected: PASS.

- [ ] **Step 4: Commit**

Commit: `feat: replay product mockup animations`

### Task 5: Validar e publicar a revisão

**Files:**
- Modify: `landing/README.md`

**Interfaces:**
- Documents: mockup de conversa, painel e comandos de validação.

- [ ] **Step 1: Atualizar README**

Documentar que hero e painel são mockups HTML/CSS animados e que as timelines reiniciam no scroll.

- [ ] **Step 2: Verificação completa**

Run:
- `node --check landing/app.js`
- `node --test landing/tests/site.test.js`
- `git diff --check`
- contrato HTML para IDs/anchors/ordem das seções;
- grep de paleta para garantir ausência de amarelo/lime legado;
- smoke local e público via ngrok para `#painel`, `data-chat-sequence` e `#8cf2b4`.

- [ ] **Step 3: Commit docs e push**

Commit: `docs: update landing showcase preview`

Push: `feat/chatbot-landing-v1` para `origin` e manter PR #43 aberto/draft.
