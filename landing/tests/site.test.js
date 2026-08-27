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

test('hero reserves its own space and contains an animated upholstery WhatsApp sequence', () => {
  const html = readIndex();
  const css = read('styles.css');
  const heroStart = html.indexOf('<section class="hero"');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  assert.match(hero, /class="hero-stage-shell"/);
  assert.match(hero, /data-chat-sequence/);
  assert.ok((hero.match(/data-chat-step/g) || []).length >= 8, 'expected at least eight animated chat steps');
  assert.match(hero, /Suede cinza/i);
  assert.match(hero, /medida aproximada/i);
  assert.match(hero, /pedido preparado para orçamento/i);
  assert.doesNotMatch(hero, /R\$\s*\d/);
  assert.match(css, /\.hero-stage-shell\s*\{[^}]*min-height:/s);
  assert.doesNotMatch(css, /\.hero-stage\s*\{[^}]*min-height:\s*760px/s);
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

test('hero keeps the approved chatbot promise and Mimu composition contracts', () => {
  const html = readIndex();
  assert.match(html, /Enquanto você trabalha, seu WhatsApp continua vendendo\./);
  assert.match(html, /class="hero-stage"/);
  assert.match(html, /class="phone-wrap"/);
  assert.match(html, /Quero ver funcionando/);
  assert.ok((html.match(/data-parallax=/g) || []).length >= 5, 'expected parallax on the phone and four bot notifications');

  for (const metric of ['24h', '>4<', '>1<', '>0<']) {
    assert.match(html, new RegExp(metric));
  }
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

test('hero uses ordered bot notifications around the WhatsApp mockup', () => {
  const html = readIndex();
  const heroStart = html.indexOf('<section class="hero"');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  assert.equal((hero.match(/data-notification-step/g) || []).length, 4);
  for (const copy of [
    'Novo orçamento',
    'Orçamento aguardando aprovação',
    'Lead classificado como quente',
    'Pagamento aguardando confirmação',
  ]) {
    assert.match(hero, new RegExp(copy));
  }
  assert.doesNotMatch(hero, /float-avatar|insight-card|takeover-card/);
});

test('WhatsApp mockup uses a dark conversation surface and friendly bot replies', () => {
  const html = readIndex();
  const css = read('styles.css');
  const heroStart = html.indexOf('<section class="hero"');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  assert.match(hero, /Perfeito! 😊/);
  assert.match(hero, /Suede cinza anotado/);
  assert.match(css, /\.chat-area\s*\{[^}]*#0b141a/s);
  assert.match(css, /\.bubble\.incoming\s*\{[^}]*#202c33/s);
  assert.match(css, /\.bubble\.outgoing\s*\{[^}]*#005c4b/s);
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

test('preview has no external font dependency or missing favicon request', () => {
  const html = readIndex();
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/);
});

test('landing README documents repeatable preview and validation commands', () => {
  const readmePath = path.join(landingDir, 'README.md');
  assert.equal(fs.existsSync(readmePath), true, 'landing/README.md must exist');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.match(readme, /python3 -m http\.server 4173 -d landing/);
  assert.match(readme, /node --test landing\/tests\/site\.test\.js/);
});
