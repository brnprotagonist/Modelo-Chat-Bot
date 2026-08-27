# Chatbot landing page Mimu parity design

## Goal

Rebuild the `Modelo Chat Bot` landing page using the current Mimu landing page as the direct visual and interaction template. The page should preserve the same section order, spatial rhythm, card compositions, scroll reveals, hero parallax, header behavior, loader, diagnostic interaction, pricing layout, FAQ accordion, and footer structure while replacing Mimu product content with approved chatbot content.

## Source of truth

Reference URL: `https://mimu.up.railway.app/`

Audited on 2026-08-27 from the published HTML/CSS/JS through Gatee.

Current Mimu section order:

1. loader + fixed pill header;
2. centered hero with social/proof row, word-reveal headline, subtitle, CTA, floating phone composition and parallax cards;
3. four metric cards;
4. `produto` with centered heading and three large cards;
5. `depoimentos` with oversized heading and staggered dark testimonial cards;
6. `diagnostico` with left copy and right interactive questionnaire card;
7. `seguranca` with centered heading, 2x2 cards and horizontal marquee;
8. `precos` with monthly/annual toggle and three pricing cards;
9. `duvidas` with centered heading and accordion cards;
10. footer with brand, navigation, newsletter-style CTA and legal line.

No extra top-level sections may be inserted between these sections.

## Mapping to Modelo Chat Bot

### Header

Keep Mimu geometry and scroll behavior. Navigation becomes `Produto`, `Como funciona`, `Preços`, `Histórias`. The `Como funciona` link scrolls to the product/flow content within the page. Main CTA becomes `Quero ver funcionando`.

A compact `Claro / Escuro` control remains available near the beginning of the page because this was explicitly approved after the first visual review. It must not change the core section order.

### Hero

Keep centered composition and phone as the visual anchor, not the left-copy layout introduced in the Signal iteration.

Headline: `Enquanto você trabalha, seu WhatsApp continua vendendo.`

Subtitle: approved chatbot seller explanation.

Phone: WhatsApp sales conversation.

Floating items reuse the same placement/rhythm as Mimu and represent:
- lead quente;
- orçamento aguardando aprovação;
- pagamento recebido;
- venda concluída;
- owner/team attention;
- avatars/concurrent conversations.

Four factual metrics remain `24h`, `4`, `1`, `0` with no fabricated performance numbers.

### Produto

Match the Mimu 3-card layout and heights.

1. `Atende no WhatsApp` with chat bubbles.
2. `Entende e qualifica` with commercial lead panel.
3. `Te chama na hora certa` as the accent card with approval/payment/handoff alerts.

### Depoimentos

Keep Mimu's staggered dark-card composition. Until real approved testimonials exist, the section must be titled `Cenários reais do fluxo` and every card explicitly marked `Exemplo`, not testimonial. Use four example cards based on approved product flows. Do not fabricate company claims or metrics.

### Diagnóstico

Keep Mimu's split layout, progress bars, single-choice answers, Back/Next behavior and final result card. Reuse the existing four chatbot qualification questions and `buildDiagnosisResult` logic.

### Segurança

Keep Mimu's 2x2 card grid with the fourth accent card plus marquee. Content:
- does not invent price;
- true human takeover;
- tenant separation;
- audit/privacy.

### Preços

Keep Mimu's monthly/annual switch and three-card visual structure. Because approved chatbot pricing does not yet exist, never show fabricated currency amounts. Cards:
- `Piloto` with `Sob consulta` and active CTA;
- `Equipe` with `Em definição`;
- `Escala` with `Depois do piloto`.

The monthly/annual toggle remains as an interaction demonstration but the copy must say that commercial values are not yet published. Switching it may update period labels but must not invent numbers.

### FAQ

Keep Mimu's rounded-card accordion behavior. Use the existing approved FAQ content about WhatsApp, playbook, multimodal input, quotes, takeover, lead qualification, Pix, and team permissions.

## Visual tokens

Use the current Mimu visual system as the base:
- Geist for display/body;
- Geist Mono for labels;
- dark default background `#0a0a0a`;
- surface `#111`;
- border `#222`;
- primary/accent `#ccff00`;
- text `#fff`;
- secondary text `#888`;
- green `#2dbe8c`;
- amber `#f4a653`;
- alert coral/red only for operational attention.

Light mode maps the same hierarchy to warm off-white surfaces without changing layout.

## Animations and interactions

Match the reference timing families:
- loader clip exit around 640ms with `cubic-bezier(0.22, 1, 0.36, 1)`;
- headline word reveal around 500ms with `cubic-bezier(0.6, 0, 0.4, 1)` and 50ms word staggering;
- card reveal around 600-700ms;
- bubble/notification spring reveals around 380-450ms using `cubic-bezier(0.34, 1.56, 0.64, 1)`;
- header size/background morph around 400ms with `cubic-bezier(0.34, 1.26, 0.64, 1)`;
- continuous `hero-float` and pointer parallax;
- marquee animation;
- FAQ grid-row accordion around 400ms.

Unlike the original Mimu one-time reveal, this chatbot landing must remove the visible class when an item leaves the viewport so animations replay when the visitor scrolls back.

Respect `prefers-reduced-motion`.

## Implementation constraints

- Static HTML/CSS/vanilla JS only. No new runtime dependency.
- Reuse the current landing files and existing diagnosis logic.
- Preserve accessibility basics: semantic headings, aria attributes, keyboard-operable controls, reduced motion.
- No fabricated pricing, social proof, conversion percentage, customer count, trial offer or testimonial.
- Keep the current feature branch and draft PR. Do not merge.
