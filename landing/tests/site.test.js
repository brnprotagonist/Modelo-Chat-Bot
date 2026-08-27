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
    'depoimentos',
    'diagnostico',
    'seguranca',
    'precos',
    'duvidas',
  ]);
});

test('hero keeps the approved chatbot promise and Mimu composition contracts', () => {
  const html = readIndex();
  assert.match(html, /Enquanto você trabalha, seu WhatsApp continua vendendo\./);
  assert.match(html, /class="hero-stage"/);
  assert.match(html, /class="phone-wrap"/);
  assert.match(html, /Quero ver funcionando/);
  assert.ok((html.match(/data-parallax=/g) || []).length >= 8, 'expected at least eight parallax elements');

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

test('Mimu testimonial layout is reused as clearly labeled examples, not fabricated testimonials', () => {
  const html = readIndex();
  const start = html.indexOf('id="depoimentos"');
  const end = html.indexOf('id="diagnostico"');
  const section = html.slice(start, end);

  assert.match(section, /Cenários reais do fluxo/);
  assert.ok((section.match(/class="story-card/g) || []).length >= 4, 'expected four example cards');
  assert.ok((section.match(/>Exemplo \d+</g) || []).length >= 4, 'example cards must be explicitly labeled');
  assert.doesNotMatch(section, /Depoimento \d+/);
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
  assert.match(security, /class="marquee"/);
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

test('theme selector supports light and dark modes and keeps a persistent preference', () => {
  const html = readIndex();
  const css = read('styles.css');

  assert.match(html, /class="theme-switcher"/);
  assert.match(html, /data-theme-choice="light"/);
  assert.match(html, /data-theme-choice="dark"/);
  assert.match(css, /html\[data-theme="light"\]/);
  assert.match(css, /--accent:\s*#c(?:c)?ff00/i);

  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme(null, true), 'dark');
  assert.equal(resolveTheme('invalid', false), 'light');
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

test('landing README documents repeatable preview and validation commands', () => {
  const readmePath = path.join(landingDir, 'README.md');
  assert.equal(fs.existsSync(readmePath), true, 'landing/README.md must exist');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.match(readme, /python3 -m http\.server 4173 -d landing/);
  assert.match(readme, /node --test landing\/tests\/site\.test\.js/);
});
