# Chatbot Landing Mimu Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the chatbot landing so its structure, spacing, section composition and animation language match the current Mimu landing page while using only approved chatbot content.

**Architecture:** Keep the static `landing/index.html`, `landing/styles.css`, and `landing/app.js` stack. Replace the current Signal-specific section composition with Mimu-parity semantic markup and CSS; retain pure diagnosis/theme helpers and add minimal vanilla JS for replayable reveals, theme, pricing switch and FAQ.

**Tech Stack:** HTML5, CSS, vanilla JavaScript, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-08-27-chatbot-landing-mimu-parity-design.md`

## Global Constraints

- No new runtime dependencies.
- Exact top-level order: hero, metrics, produto, depoimentos, diagnostico, seguranca, precos, duvidas, footer.
- No fabricated prices, metrics, customer counts, testimonials or trial claims.
- Scroll reveals must replay when elements leave and re-enter the viewport.
- Preserve the approved light/dark theme control.
- Do not merge the draft PR.

---

### Task 1: Lock the reference structure in tests

**Files:**
- Modify: `landing/tests/site.test.js`

**Interfaces:**
- Consumes: `landing/index.html`, `landing/app.js`, `landing/styles.css`.
- Produces: structural contract for Mimu parity.

- [ ] Write failing tests for section order, three product cards, staggered example cards, security grid, pricing area, FAQ, parallax count, theme toggle and replayable reveal.
- [ ] Run `node --test landing/tests/site.test.js` and confirm failures are caused by missing `depoimentos`/`precos` parity.

### Task 2: Rebuild semantic page structure

**Files:**
- Modify: `landing/index.html`

**Interfaces:**
- Produces the DOM queried by `landing/app.js` and validated by the site tests.

- [ ] Rebuild header, centered hero, metric row, product, examples, diagnostic, security, pricing, FAQ and footer in exact reference order.
- [ ] Keep approved chatbot copy and remove Signal-only top-level sections.
- [ ] Run structural tests until markup checks pass or only behavior/style checks remain.

### Task 3: Match Mimu geometry and visual system

**Files:**
- Modify: `landing/styles.css`

**Interfaces:**
- Consumes semantic classes from `landing/index.html`.
- Produces responsive Mimu-parity layout and both dark/light themes.

- [ ] Replace Signal-specific layout overrides with dark Mimu tokens and equivalent container widths, heights, rounded cards, hero composition, staggered examples, diagnostic split, 2x2 security, 3-card pricing and accordion geometry.
- [ ] Add mobile/tablet behavior matching the reference stack order.
- [ ] Preserve reduced-motion behavior.

### Task 4: Match interactions and replayable animations

**Files:**
- Modify: `landing/app.js`
- Modify: `landing/tests/site.test.js`

**Interfaces:**
- `resolveTheme(storedTheme, prefersDark)` remains pure and exported for tests.
- `buildDiagnosisResult(answers)` remains pure and exported for tests.

- [ ] Add/reuse header morph, loader, word reveal, staggered card reveal, pointer parallax, theme persistence, pricing switch, diagnostic flow and FAQ accordion.
- [ ] Ensure reveal observers toggle visibility both on entry and exit.
- [ ] Run `node --check landing/app.js` and all tests.

### Task 5: Document, validate and publish preview

**Files:**
- Modify: `landing/README.md`
- Modify: `docs/research/2026-08-27-landing-page-mimu-reference-chatbot.md`

**Interfaces:**
- Documents exact parity directive and repeatable preview commands.

- [ ] Update docs with the fresh 2026-08-27 Mimu audit and exact-parity decision.
- [ ] Run `node --check landing/app.js`, `node --test landing/tests/site.test.js`, `git diff --check`, HTML anchor/asset smoke checks and public ngrok smoke.
- [ ] Commit focused changes, push `feat/chatbot-landing-v1`, and keep PR #43 as draft.
