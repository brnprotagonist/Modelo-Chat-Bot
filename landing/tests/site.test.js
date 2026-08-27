const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildDiagnosisResult } = require('../app.js');

const landingDir = path.resolve(__dirname, '..');
const indexPath = path.join(landingDir, 'index.html');

function readIndex() {
  return fs.readFileSync(indexPath, 'utf8');
}

test('landing page exposes the approved V1 structure and hero copy', () => {
  const html = readIndex();
  for (const id of ['produto', 'como-funciona', 'cenarios', 'diagnostico', 'seguranca', 'piloto', 'duvidas']) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  assert.match(html, /Enquanto você trabalha, seu WhatsApp continua vendendo\./);
  assert.match(html, /Quero ver funcionando/);
});

test('landing page does not publish fabricated proof or pricing', () => {
  const html = readIndex();
  for (const banned of ['+400', '% mais vendas', 'R$ 39', '7 dias grátis']) {
    assert.equal(html.includes(banned), false, `found banned claim: ${banned}`);
  }
});


test('landing page demonstrates the approved product states and flow', () => {
  const html = readIndex();
  for (const metric of ['24h', '>4<', '>1<', '>0<']) {
    assert.match(html, new RegExp(metric));
  }
  for (const label of [
    'Atende no WhatsApp',
    'Entende e qualifica',
    'Te chama na hora certa',
    'Lead quente',
    'Orçamento aguardando aprovação',
    'Pagamento recebido',
    'Venda concluída',
    'Cliente chama',
    'Bot atende',
    'Orçamento',
    'Pagamento',
    'Humano assume',
  ]) {
    assert.equal(html.includes(label), true, `missing product label: ${label}`);
  }
});


test('diagnostic maps common pain profiles to the right commercial focus', () => {
  assert.equal(
    buildDiagnosisResult(['demora', 'orcamento-manual', 'preco-variavel']).focus,
    'Atendimento + pré-orçamento',
  );
  assert.equal(
    buildDiagnosisResult(['perco-mensagens', 'equipe', 'qualificacao']).focus,
    'Triagem + priorização de leads',
  );
});

test('FAQ starts collapsed and exposes accessible controls', () => {
  const html = readIndex();
  const faqButtons = [...html.matchAll(/<button[^>]*class="faq-question"[^>]*>/g)].map((match) => match[0]);
  assert.ok(faqButtons.length >= 6, 'expected at least six FAQ controls');
  for (const button of faqButtons) {
    assert.match(button, /aria-expanded="false"/);
    assert.match(button, /aria-controls="faq-panel-/);
  }
});


test('landing README documents repeatable preview and validation commands', () => {
  const readmePath = path.join(landingDir, 'README.md');
  assert.equal(fs.existsSync(readmePath), true, 'landing/README.md must exist');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.match(readme, /python3 -m http\.server 4173 -d landing/);
  assert.match(readme, /node --test landing\/tests\/site\.test\.js/);
});
