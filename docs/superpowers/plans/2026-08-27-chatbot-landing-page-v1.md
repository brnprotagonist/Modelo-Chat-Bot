# Chatbot Landing Page V1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a first functional landing-page prototype for Modelo Chat Bot that follows the approved Mimu reference structure while demonstrating the chatbot's real sales workflow without invented metrics, testimonials, or prices.

**Architecture:** A dependency-free static site lives in `landing/` with one HTML document, one stylesheet, and one JavaScript file. Native CSS handles layout, reveal animations and floating motion; native browser APIs handle scroll reveal, lightweight pointer parallax, the diagnostic flow and FAQ accordion. A small Node built-in test suite validates the page contract and the diagnostic decision function.

**Tech Stack:** HTML5, CSS3, vanilla JavaScript, Node.js built-in `node:test` and `assert`, Python stdlib HTTP server for preview.

**Spec:** `docs/research/2026-08-27-landing-page-mimu-reference-chatbot.md`

## Global Constraints

- Keep the visual structure close to the Mimu reference while adapting all content to Modelo Chat Bot.
- Do not invent customer counts, conversion rates, testimonials, prices, trial periods, or guarantees.
- Use product facts already approved in `docs/REQUISITOS.md` and `docs/product/BOT-SKELETON.md`.
- Preserve accessibility basics: semantic sections, keyboard-accessible controls, `aria-expanded` on FAQ buttons, visible focus states and `prefers-reduced-motion` fallbacks.
- Mobile must remain usable without horizontal overflow.
- No framework or runtime dependency for this V1.

---

### Task 1: Static page contract and shell

**Files:**
- Create: `landing/index.html`
- Create: `landing/styles.css`
- Create: `landing/app.js`
- Create: `landing/tests/site.test.js`

**Interfaces:**
- Consumes: approved LP structure and product copy from the spec.
- Produces: section IDs `produto`, `como-funciona`, `cenarios`, `diagnostico`, `seguranca`, `piloto`, and `duvidas`; browser entrypoint `landing/index.html`.

- [ ] **Step 1: Write the failing contract test**

Create `landing/tests/site.test.js` using Node built-ins. The test must read `landing/index.html`, assert the required section IDs, assert the hero headline `Enquanto você trabalha, seu WhatsApp continua vendendo.`, assert the CTA text `Quero ver funcionando`, and assert that no banned fabricated proof strings such as `+400`, `% mais vendas`, `R$ 39` or `7 dias grátis` appear.

- [ ] **Step 2: Run the test and verify RED**

Run: `node --test landing/tests/site.test.js`

Expected: FAIL because `landing/index.html` does not exist.

- [ ] **Step 3: Write the minimum page shell**

Create a valid HTML document linking `styles.css` and `app.js`, add the fixed header, the seven required sections, semantic headings, CTA anchors and a footer. Create empty/minimal CSS and JS files so the page loads without missing assets.

- [ ] **Step 4: Run the test and verify GREEN**

Run: `node --test landing/tests/site.test.js`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add landing/index.html landing/styles.css landing/app.js landing/tests/site.test.js
git commit -m "feat: add chatbot landing page shell"
```

### Task 2: Hero, product demonstration and responsive visual system

**Files:**
- Modify: `landing/index.html`
- Modify: `landing/styles.css`
- Modify: `landing/tests/site.test.js`

**Interfaces:**
- Consumes: section shell from Task 1.
- Produces: splash loader, translucent header, animated hero phone mockup, floating lead/status cards, four factual product metrics, three product cards, workflow strip, scenario cards, security cards and pilot card layout.

- [ ] **Step 1: Extend the contract test first**

Add assertions for the factual metrics `24h`, `4`, `1`, `0`; the product labels `Atende no WhatsApp`, `Entende e qualifica`, `Te chama na hora certa`; the states `Lead quente`, `Orçamento aguardando aprovação`, `Pagamento recebido`, `Venda concluída`; and the product flow labels `Cliente chama`, `Bot atende`, `Orçamento`, `Pagamento`, `Humano assume`.

- [ ] **Step 2: Run the test and verify RED**

Run: `node --test landing/tests/site.test.js`

Expected: FAIL because the new visual/product content is absent.

- [ ] **Step 3: Implement the minimum complete visual V1**

Build the hero with a CSS phone mockup and chat bubbles, floating status cards, word-reveal-ready headline markup and four factual metric cards. Add the three product cards, a compact `como-funciona` workflow, four clearly labeled example scenarios instead of fake testimonials, the security section, and pilot cards with `Sob consulta`/`Em breve` instead of invented prices. Use CSS custom properties, fluid type with `clamp()`, responsive grids, `position: sticky/fixed` only where needed, native keyframes for float/marquee, and `prefers-reduced-motion` overrides.

- [ ] **Step 4: Run the test and verify GREEN**

Run: `node --test landing/tests/site.test.js`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add landing/index.html landing/styles.css landing/tests/site.test.js
git commit -m "feat: build chatbot landing page visual v1"
```

### Task 3: Diagnostic, FAQ, reveals and parallax

**Files:**
- Modify: `landing/index.html`
- Modify: `landing/app.js`
- Modify: `landing/styles.css`
- Modify: `landing/tests/site.test.js`

**Interfaces:**
- Consumes: markup from Task 2.
- Produces: `buildDiagnosisResult(answers)` returning `{ title, body, focus }`; interactive diagnostic stepper; accessible FAQ toggles; scroll reveal; header scroll state; lightweight pointer parallax.

- [ ] **Step 1: Write failing behavior tests**

In `landing/tests/site.test.js`, require `../app.js` and test `buildDiagnosisResult()` with at least two answer profiles. One profile containing `demora`, `orcamento-manual`, and `preco-variavel` must return focus `Atendimento + pré-orçamento`; one profile containing `perco-mensagens`, `equipe`, and `qualificacao` must return focus `Triagem + priorização de leads`. Also assert every FAQ button in the HTML carries `aria-expanded="false"` initially.

- [ ] **Step 2: Run the test and verify RED**

Run: `node --test landing/tests/site.test.js`

Expected: FAIL because `buildDiagnosisResult` is not exported/implemented and FAQ markup is not complete.

- [ ] **Step 3: Implement the interactions minimally**

Implement the pure diagnosis function first, export it only when CommonJS exists, and wire the browser behavior behind a `document` guard. Add four diagnostic steps with single-choice buttons, back/next controls and a result view. Add FAQ buttons with `aria-controls`, `aria-expanded`, keyboard-native button behavior and hidden panels. Add `IntersectionObserver` reveal, scroll-based header class, pointer parallax using `requestAnimationFrame`, and loader dismissal after the first paint. Do not add animation libraries.

- [ ] **Step 4: Run tests and verify GREEN**

Run: `node --test landing/tests/site.test.js`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add landing/index.html landing/app.js landing/styles.css landing/tests/site.test.js
git commit -m "feat: add landing page interactions"
```

### Task 4: Final validation and preview instructions

**Files:**
- Create: `landing/README.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: complete static LP V1.
- Produces: repeatable local preview and validation commands.

- [ ] **Step 1: Add a failing documentation contract check**

Extend `landing/tests/site.test.js` to assert `landing/README.md` exists and documents both `python3 -m http.server 4173 -d landing` and `node --test landing/tests/site.test.js`.

- [ ] **Step 2: Run test and verify RED**

Run: `node --test landing/tests/site.test.js`

Expected: FAIL because `landing/README.md` does not yet exist.

- [ ] **Step 3: Add minimal docs**

Document the preview/test commands in `landing/README.md` and add a `Landing page V1` link to the root `README.md`.

- [ ] **Step 4: Validate everything**

Run:

```bash
node --check landing/app.js
node --test landing/tests/site.test.js
python3 -m http.server 4173 -d landing >/tmp/modelo-chatbot-lp.log 2>&1 &
SERVER_PID=$!
sleep 1
curl -fsS http://127.0.0.1:4173/ | grep -F "Enquanto você trabalha, seu WhatsApp continua vendendo."
kill "$SERVER_PID"
git diff --check
```

Expected: all commands exit 0.

- [ ] **Step 5: Commit**

```bash
git add landing/README.md README.md landing/tests/site.test.js
git commit -m "docs: add landing page preview instructions"
```
