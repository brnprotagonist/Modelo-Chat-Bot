const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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
