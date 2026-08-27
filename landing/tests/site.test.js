const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildDiagnosisResult, resolveTheme } = require('../app.js');

const landingDir = path.resolve(__dirname, '..');
const indexPath = path.join(landingDir, 'index.html');

function read(name) {
  return fs.readFileSync(path.join(landingDir, name), 'utf8');
}

function readIndex() {
  return fs.readFileSync(indexPath, 'utf8');
}

test('landing page follows the Mimu section order without extra top-level sections', () => {
  const html = readIndex();
  const sectionIds = [...html.matchAll(/<section\b[^>]*>/g)]
    .map((match) => /id="([^"]+)"/.exec(match[0])?.[1] || 'hero');

  assert.deepEqual(sectionIds, [
    'hero',
    'produto',
    'painel',
    'depoimentos',
    'diagnostico',
    'seguranca',
    'precos',
    'duvidas',
  ]);
});

test('hero matches the approved uploaded reference', () => {
  const html = readIndex();
  const heroStart = html.indexOf('<section class="hero');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  for (const copy of [
    'Do primeiro oi ao PIX pago, sem você digitar.',
    'Um vendedor virtual no WhatsApp que responde na hora, entende o que o cliente quer, conduz até o orçamento e ainda separa quem é lead quente do resto.',
    'Falar com a gente',
    'Ver como funciona',
    'Resposta no mesmo dia. Sem compromisso.',
    'Lead quente detectado',
    'WhatsApp Business',
    'Tapeçaria Robinson',
    'online agora',
    'respondeu em 4s',
    'Pix confirmado',
    'R$ 1.480,00',
  ]) {
    assert.match(hero, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(hero, /class="reference-hero/);
  assert.match(hero, /class="reference-phone/);
  assert.doesNotMatch(hero, /Em piloto na Tapeçaria Robinson|reference-pilot-pill/);
  assert.doesNotMatch(hero, /metric-grid|hero-stage-shell|data-notification-step/);
});

test('hero WhatsApp mockup uses the exact six-message timeline from the uploaded ZIP', () => {
  const html = readIndex();
  const app = read('app.js');
  const heroStart = html.indexOf('<section class="hero');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  assert.match(hero, /data-reference-chat-area/);
  assert.match(hero, /data-reference-typing/);
  assert.equal((hero.match(/class="reference-message/g) || []).length, 0, 'chat messages should be injected by the ZIP timeline');

  for (const copy of [
    'oi, vocês reformam sofá de canto?',
    'Oi! Reformamos sim 🙌 Me manda uma foto do sofá e a medida aproximada?',
    'tem uns 2,80m. quero trocar o tecido',
    'Perfeito. Em linho fica R$ 1.480 com espuma nova, prazo de 12 dias. Quer que eu reserve a agenda?',
    'quero sim, pode mandar o Pix',
    'Mandei a chave aí em cima. Assim que cair eu te confirmo por aqui ✅',
  ]) {
    assert.match(app, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(app, /n === 0 \? 500 : 1100/);
  assert.match(app, /setTimeout\(tick, 1500\)/);
  assert.match(app, /setTimeout\([^;]+3800\)/s);
});

test('owner panel showcase follows product and contains the main operational states', () => {
  const html = readIndex();
  const start = html.indexOf('id="painel"');
  const end = html.indexOf('id="depoimentos"');
  const panel = html.slice(start, end);

  assert.ok(start > 0, 'owner panel section must exist');
  assert.match(panel, /Painel do Proprietário/);
  assert.match(panel, /Quando precisa de você, o painel organiza tudo\./);
  assert.match(panel, /class="owner-panel-mockup/);
  assert.match(panel, /data-panel-sequence/);
  assert.ok((panel.match(/data-panel-step/g) || []).length >= 8, 'expected animated dashboard steps');
  for (const state of [
    'Orçamentos aguardando valor',
    'Pagamentos para confirmar',
    'Atendimento humano',
    'Leads quentes',
    'João Silva',
    'Assumir conversa',
    'Devolver para IA',
  ]) {
    assert.match(panel, new RegExp(state));
  }
});

test('owner panel uses the readable ZIP canvas and its live interaction timeline', () => {
  const html = readIndex();
  const css = read('styles.css');
  const app = read('app.js');
  const start = html.indexOf('id="painel"');
  const end = html.indexOf('id="depoimentos"');
  const panel = html.slice(start, end);

  assert.match(panel, /class="panel-browser-bar/);
  assert.match(panel, /class="panel-scale-viewport/);
  assert.match(panel, /data-panel-cursor/);
  assert.match(panel, /data-panel-toast/);
  assert.match(css, /width:\s*1104px/);
  assert.match(css, /height:\s*800px/);
  assert.match(css, /background:\s*#f4f5f7/i);
  assert.doesNotMatch(css.slice(css.indexOf('.owner-panel-section')), /font-size:\s*[4-7](?:\.\d+)?px/);

  for (const hold of ['1100', '700', '900', '1200', '1800', '1400']) {
    assert.match(app, new RegExp(`hold:\\s*${hold}`));
  }
  assert.match(app, /Conversa assumida por Roberto Silva/);
  assert.match(app, /Orçamento #1042 enviado · R\$ 1\.200/);
  assert.match(app, /Pagamento confirmado · R\$ 600/);
  assert.match(app, /Reforma sofá movida para WON/);
});

test('hero replacement does not duplicate sections from the rest of the landing', () => {
  const html = readIndex();
  const heroStart = html.indexOf('<section class="hero');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  assert.doesNotMatch(hero, /Painel do Proprietário|Exemplos de avaliações de clientes|Diagnóstico grátis/);
  assert.equal((html.match(/id="produto"/g) || []).length, 1);
  assert.equal((html.match(/id="painel"/g) || []).length, 1);
});

test('product section has exactly three Mimu-style capability cards', () => {
  const html = readIndex();
  const productStart = html.indexOf('id="produto"');
  const productEnd = html.indexOf('id="depoimentos"');
  const product = html.slice(productStart, productEnd);

  assert.equal((product.match(/class="product-card/g) || []).length, 3);
  for (const label of ['Atende no WhatsApp', 'Entende e qualifica', 'Te chama na hora certa']) {
    assert.equal(product.includes(label), true, `missing product card: ${label}`);
  }
});

test('customer-style review cards are transparent examples, not fabricated testimonials', () => {
  const html = readIndex();
  const start = html.indexOf('id="depoimentos"');
  const end = html.indexOf('id="diagnostico"');
  const section = html.slice(start, end);

  assert.match(section, /Exemplos de avaliações de clientes/);
  assert.match(section, /Não são depoimentos publicados/);
  assert.match(section, /onze da noite/i);
  assert.ok((section.match(/class="story-card/g) || []).length >= 4, 'expected four review example cards');
  assert.ok((section.match(/>Exemplo de avaliação</g) || []).length >= 4, 'review examples must be explicitly labeled');
  assert.doesNotMatch(section, /Cenários reais do fluxo/);
});

test('diagnostic keeps four steps and maps common pain profiles', () => {
  const html = readIndex();
  assert.match(html, /id="diagnostico"/);
  assert.match(html, /diagnosis-progress-bars/);

  assert.equal(
    buildDiagnosisResult(['demora', 'orcamento-manual', 'preco-variavel']).focus,
    'Atendimento + pré-orçamento',
  );
  assert.equal(
    buildDiagnosisResult(['perco-mensagens', 'equipe', 'qualificacao']).focus,
    'Triagem + priorização de leads',
  );
});

test('security, pricing and FAQ match the reference section shapes', () => {
  const html = readIndex();
  const security = html.slice(html.indexOf('id="seguranca"'), html.indexOf('id="precos"'));
  const pricing = html.slice(html.indexOf('id="precos"'), html.indexOf('id="duvidas"'));

  assert.equal((security.match(/class="security-card/g) || []).length, 4);
  assert.doesNotMatch(security, /class="marquee"/);
  assert.equal((pricing.match(/class="pricing-card/g) || []).length, 3);
  assert.match(pricing, /data-billing="monthly"/);
  assert.match(pricing, /data-billing="annual"/);
  assert.doesNotMatch(pricing, /R\$\s*\d/);

  const faqButtons = [...html.matchAll(/<button[^>]*class="faq-question"[^>]*>/g)].map((match) => match[0]);
  assert.ok(faqButtons.length >= 8, 'expected at least eight FAQ controls');
  for (const button of faqButtons) {
    assert.match(button, /aria-expanded="false"/);
    assert.match(button, /aria-controls="faq-panel-/);
  }
});

test('dark theme uses the approved mint palette with no yellow or lime accents', () => {
  const html = readIndex();
  const css = read('styles.css').toLowerCase();

  for (const token of [
    '--bg: #0a0a0a',
    '--band: #0c0c0c',
    '--surface: #0f0f0f',
    '--surface-2: #101010',
    '--panel: #141414',
    '--ink: #f2f1ed',
    '--muted: #9c9c95',
    '--muted-card: #8b8b85',
    '--muted-footer: #6b6b66',
    '--accent: #8cf2b4',
    '--accent-hover: #b6f8ce',
    '--accent-progress: #5fe0a0',
    '--message-sent: #1f3a2c',
    '--lead-hot: #ff6b4a',
    '--lead-cold: #6ea8ff',
  ]) {
    assert.match(css, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  for (const yellow of ['#ccff00', '#99cc00', '#f4a653', '#ffc44a', '#ffae24']) {
    assert.equal(css.includes(yellow), false, `found legacy yellow/lime: ${yellow}`);
  }
  assert.doesNotMatch(html, /status-icon amber/);
});

test('theme selector supports light and dark modes and keeps a persistent preference', () => {
  const html = readIndex();
  const css = read('styles.css');

  assert.match(html, /class="theme-switcher"/);
  const heroStart = html.indexOf('<section class="hero');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);
  assert.match(hero, /class="theme-switcher"/);
  assert.match(css, /\.theme-switcher\s*\{[^}]*position:\s*absolute[^}]*left:/s);
  assert.doesNotMatch(css, /\.theme-switcher\s*\{[^}]*position:\s*fixed/s);
  assert.match(html, /data-theme-choice="light"/);
  assert.match(html, /data-theme-choice="dark"/);
  assert.match(css, /html\[data-theme="light"\]/);
  assert.match(css, /--accent:\s*#8cf2b4/i);

  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme(null, true), 'dark');
  assert.equal(resolveTheme('invalid', false), 'light');
});

test('WhatsApp and owner panel timelines replay when they re-enter the viewport', () => {
  const app = read('app.js');
  assert.match(app, /data-chat-sequence/);
  assert.match(app, /data-panel-sequence/);
  assert.match(app, /classList\.toggle\(['"]is-playing['"],\s*entry\.isIntersecting\)/);
  assert.doesNotMatch(app, /sequenceObserver\.unobserve/);
});

test('scroll reveals replay after elements leave the viewport', () => {
  const app = read('app.js');
  assert.match(app, /classList\.toggle\(['"]is-visible['"],\s*entry\.isIntersecting\)/);
  assert.doesNotMatch(app, /observer\.unobserve\(entry\.target\)/);
});

test('landing page does not publish fabricated proof or pricing', () => {
  const html = readIndex();
  for (const banned of ['+400', '% mais vendas', 'R$ 39', '7 dias grátis', 'negócios já usam']) {
    assert.equal(html.includes(banned), false, `found banned claim: ${banned}`);
  }
});

test('Pulso brand follows the approved master wordmark and transparent robot P mark', () => {
  const html = readIndex();
  const css = read('styles.css');
  const assets = [
    'assets/pulso-mark.svg',
    'assets/pulso-mark-online.svg',
    'assets/pulso-mark-active.svg',
    'assets/pulso-mark-success.svg',
    'assets/pulso-wordmark-dark.svg',
    'assets/pulso-wordmark-light.svg',
  ];

  for (const asset of assets) {
    assert.equal(fs.existsSync(path.join(landingDir, asset)), true, `${asset} is missing`);
  }

  for (const asset of assets.slice(0, 4)) {
    const svg = fs.readFileSync(path.join(landingDir, asset), 'utf8');
    assert.doesNotMatch(svg, /id="bg"/i, `${asset} must not have a badge background`);
    assert.doesNotMatch(svg, /width="118" height="118" rx="29"/, `${asset} must stay transparent`);
    assert.match(svg, /data-master="pulso-2026-08-27"/);
  }

  for (const asset of assets.slice(4)) {
    const svg = fs.readFileSync(path.join(landingDir, asset), 'utf8');
    assert.match(svg, /data-master="pulso-2026-08-27"/);
    assert.match(svg, /data-letter="p"/, `${asset} must include the Pulso P`);
    assert.match(svg, /data-letter="o"/);
  }

  assert.match(html, /<title>Pulso \| Atendimento inteligente<\/title>/);
  assert.match(html, /rel="icon" href="assets\/pulso-mark\.svg"/);
  assert.match(html, /class="brand-wordmark"/);
  assert.match(html, /class="panel-brand-wordmark"/);
  assert.match(html, /class="panel-heading-wordmark"/);
  assert.match(html, /class="loader-logo" src="assets\/pulso-mark-online\.svg"/);
  assert.match(html, /class="pix-brand-state" src="assets\/pulso-mark-success\.svg"/);
  assert.match(html, /class="notification-app-icon" src="assets\/pulso-mark-active\.svg"/);
  assert.match(html, /class="notification-app-icon" src="assets\/pulso-mark-success\.svg"/);
  assert.match(html, /class="notification-app-icon" src="assets\/pulso-mark-online\.svg"/);
  assert.doesNotMatch(html, /class="brand-mark-image"/);
  assert.doesNotMatch(html, /class="panel-brand-mark"/);
  assert.doesNotMatch(html, /class="panel-heading-mark"/);
  assert.doesNotMatch(html, /class="copyright-mark"/);
  assert.doesNotMatch(html, /<strong>Pulso<\/strong>/);
  assert.doesNotMatch(html, /© 2026 Pulso/);
  assert.doesNotMatch(html, />modelo\.<\/span>/);
  assert.doesNotMatch(html, />modelo\.<\/strong>/);
  assert.doesNotMatch(html, /Modelo Chat Bot/);
  assert.match(css, /pulso-wordmark-dark\.svg/);
  assert.match(css, /pulso-wordmark-light\.svg/);
});

test('preview has no external font dependency or missing favicon request', () => {
  const html = readIndex();
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(html, /<link rel="icon" href="assets\/pulso-mark\.svg" type="image\/svg\+xml">/);
  assert.equal(fs.existsSync(path.join(landingDir, 'assets/pulso-mark.svg')), true);
});

test('landing README documents repeatable preview and validation commands', () => {
  const readmePath = path.join(landingDir, 'README.md');
  assert.equal(fs.existsSync(readmePath), true, 'landing/README.md must exist');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.match(readme, /python3 -m http\.server 4173 -d landing/);
  assert.match(readme, /node --test landing\/tests\/site\.test\.js/);
});
