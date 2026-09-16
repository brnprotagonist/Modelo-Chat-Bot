const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildDiagnosisResult, buildDiagnosisMessage, buildWhatsAppUrl, resolveTheme } = require('../app.js');

const landingDir = path.resolve(__dirname, '..');
const indexPath = path.join(landingDir, 'index.html');

function read(name) {
  return fs.readFileSync(path.join(landingDir, name), 'utf8');
}

function readIndex() {
  return fs.readFileSync(indexPath, 'utf8');
}

test('landing exposes complete Open Graph metadata for WhatsApp link previews', () => {
  const html = readIndex();

  assert.match(html, /<meta property="og:title" content="Pulso \| Atendimento inteligente">/);
  assert.match(html, /<meta property="og:description" content="[^"]+">/);
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/pulso-ewb\.pages\.dev\/\?wa=20260916-jpg2">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/pulso-ewb\.pages\.dev\/assets\/pulso-share-whatsapp-20260916\.jpg">/);
  assert.match(html, /<meta property="og:image:secure_url" content="https:\/\/pulso-ewb\.pages\.dev\/assets\/pulso-share-whatsapp-20260916\.jpg">/);
  assert.match(html, /<meta property="og:image:type" content="image\/jpeg">/);
  assert.match(html, /<meta property="og:image:width" content="1200">/);
  assert.match(html, /<meta property="og:image:height" content="628">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /<meta property="og:image:alt" content="[^"]+">/);
  assert.ok(fs.existsSync(path.join(landingDir, 'assets', 'pulso-share.png')));
  assert.ok(fs.existsSync(path.join(landingDir, 'assets', 'pulso-share-whatsapp-20260916.jpg')));
});

test('landing page follows the Mimu section order without extra top-level sections', () => {
  const html = readIndex();
  const sectionIds = [...html.matchAll(/<section\b[^>]*>/g)]
    .map((match) => /id="([^"]+)"/.exec(match[0])?.[1] || 'hero');

  assert.deepEqual(sectionIds, [
    'hero',
    'produto',
    'painel',
    'na-pratica',
    'diagnostico',
    'seguranca',
    'como-comecar',
    'duvidas',
  ]);
});

test('hero uses the approved Pulso commercial copy and keeps the reference phone', () => {
  const html = readIndex();
  const heroStart = html.indexOf('<section class="hero');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  for (const copy of [
    'Do primeiro oi ao PIX pago, sem você digitar.',
    'Enquanto você trabalha, seus clientes recebem resposta na hora. A conversa continua avançando até a venda, e você só entra quando realmente precisa.',
    'Quero ver funcionando',
    'Ver como funciona',
    'Cliente perto de fechar',
    'Respondeu agora',
    'Orçamento pronto',
    'PIX confirmado',
  ]) {
    assert.match(hero, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(hero, /class="reference-hero/);
  assert.match(hero, /class="reference-phone/);
  assert.doesNotMatch(hero, /Resposta no mesmo dia\. Sem compromisso\.|Lead quente detectado|Falar com a gente/);
});

test('hero WhatsApp mockup follows the approved sales journey', () => {
  const html = readIndex();
  const app = read('app.js');
  const heroStart = html.indexOf('<section class="hero');
  const productStart = html.indexOf('id="produto"');
  const hero = html.slice(heroStart, productStart);

  assert.match(hero, /data-reference-chat-area/);
  assert.match(hero, /data-reference-typing/);
  assert.equal((hero.match(/class="reference-message/g) || []).length, 0, 'chat messages should be injected by the timeline');

  for (const copy of [
    'Oi, queria reformar meu sofá.',
    'Claro! Me manda uma foto e a medida aproximada.',
    'Enviei. Tem 2,80 m.',
    'Perfeito. Já consigo preparar seu orçamento.',
    'Gostei. Pode mandar o Pix.',
    'Pagamento confirmado ✅ Nossa equipe continua com você por aqui.',
  ]) {
    assert.match(app, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(app, /area\.scrollTop = area\.scrollHeight/);
  assert.match(app, /setTimeout\(tick, 900\)/);
  assert.match(app, /n === 0 \? 400 : 650/);
  assert.match(read('styles.css'), /\.reference-phone\s*\{[^}]*height:\s*470px/s);
  assert.match(read('styles.css'), /\.reference-chat-area\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(read('styles.css'), /@media \(max-width:\s*560px\)[\s\S]*\.reference-phone\s*\{[^}]*height:\s*428px/s);
});

test('owner panel prioritizes decisions and uses the approved customer-friendly states', () => {
  const html = readIndex();
  const start = html.indexOf('id="painel"');
  const end = html.indexOf('id="na-pratica"');
  const panel = html.slice(start, end);

  assert.ok(start > 0, 'owner panel section must exist');
  for (const copy of [
    'Você não acompanha tudo. Só entra quando precisa.',
    'Precisa de você agora',
    'Aguardando valor',
    'Aguardando conferência',
    'Cliente pediu uma pessoa',
    'Clientes perto de fechar',
    'João está perto de fechar',
    'Só falta o valor',
    'Enviar valor e deixar a Pulso continuar',
    'Comprovante recebido',
    'Pausar atendimento inteligente',
    'Você não precisa ficar com o painel aberto.',
  ]) {
    assert.match(panel, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(panel, /class="owner-panel-mockup/);
  assert.match(panel, /data-panel-sequence/);
  assert.doesNotMatch(panel, /IA_ACTIVE|HUMANO_ATIVO|Aguardando ADM|Leads quentes sem próximo passo|WON/);
});

test('owner panel keeps the readable canvas and animates human decisions', () => {
  const html = readIndex();
  const css = read('styles.css');
  const app = read('app.js');
  const start = html.indexOf('id="painel"');
  const end = html.indexOf('id="na-pratica"');
  const panel = html.slice(start, end);

  assert.match(panel, /class="panel-browser-bar/);
  assert.match(panel, /class="panel-scale-viewport/);
  assert.match(panel, /data-panel-cursor/);
  assert.match(panel, /data-panel-toast/);
  assert.match(css, /width:\s*1104px/);
  assert.match(css, /height:\s*800px/);
  assert.match(css, /background:\s*#f4f5f7/i);

  assert.match(html, /Pulso · Painel ADM · Hoje/);
  assert.match(html, /\+55 13 99732-4724/);
  assert.match(html, /Daniel Prado/);
  assert.match(app, /Conversa assumida por Daniel Prado/);
  assert.doesNotMatch(html, /painel\.chatbot\.com\.br|99777-8888|Roberto Silva/);
  assert.match(app, /Valor enviado · R\$ 1\.200\. Pulso continuou o atendimento/);
  assert.match(app, /Pagamento confirmado · R\$ 600/);
  assert.match(app, /Venda confirmada\. Atendimento passou para a equipe/);
  assert.match(app, /panelBaseFrame = \{[^}]*orc: 2, pag: 1, hum: 1, quentes: 3/s);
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

test('product section has the three approved capability cards', () => {
  const html = readIndex();
  const productStart = html.indexOf('id="produto"');
  const productEnd = html.indexOf('id="painel"');
  const product = html.slice(productStart, productEnd);

  assert.equal((product.match(/class="product-card/g) || []).length, 3);
  for (const copy of [
    'Muito mais do que responder mensagem.',
    'Pode falar do jeito de sempre.',
    'A conversa não fica parada.',
    'Quando precisa de você, ela chama.',
    'Esse cliente está perto de fechar',
    'Orçamento aguardando valor',
    'Comprovante recebido para conferir',
    'Cliente quer falar com uma pessoa',
  ]) {
    assert.match(product, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(product, /Atende no WhatsApp|Entende e qualifica|Te chama na hora certa/);
});

test('practical scenarios show recognizable situations without fabricated testimonials', () => {
  const html = readIndex();
  const start = html.indexOf('id="na-pratica"');
  const end = html.indexOf('id="diagnostico"');
  const section = html.slice(start, end);

  assert.ok(start > 0, 'practical scenarios section must exist');
  for (const copy of [
    'Na prática, o que muda',
    'A Pulso cuida das conversas que normalmente ficam esperando, se perdem no movimento ou acabam sobrando para você resolver depois.',
    'Chamaram depois do horário? A conversa não fica para amanhã.',
    'O orçamento chega para você quase pronto.',
    'Quem está perto de comprar não passa despercebido.',
    'Chegou o comprovante? Você só precisa conferir.',
    'Resposta na hora, mesmo fora do expediente',
    'Só falta o valor',
    'Esse cliente está perto de fechar',
  ]) {
    assert.match(section, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(section, /E se o cliente pedir uma pessoa\?<\/strong>\s*A Pulso chama sua equipe e para de responder\./);
  assert.equal((section.match(/class="story-card/g) || []).length, 4);
  assert.doesNotMatch(section, /Exemplo de avaliação|Exemplos de avaliações|depoimento|case de sucesso/i);
});

test('diagnostic uses the approved four questions and returns a useful starting point', () => {
  const html = readIndex();
  const app = read('app.js');
  const start = html.indexOf('id="diagnostico"');
  const end = html.indexOf('id="seguranca"');
  const section = html.slice(start, end);

  for (const copy of [
    'Diagnóstico rápido',
    'Onde seu WhatsApp está deixando clientes esperando?',
    'Responda quatro perguntas rápidas e veja por onde a Pulso poderia começar no seu atendimento.',
  ]) {
    assert.match(section, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  for (const copy of [
    'O que mais te dá trabalho no WhatsApp hoje?',
    'Em um dia normal, mais ou menos quantas pessoas chamam vocês no WhatsApp?',
    'Como funciona o preço do que você vende?',
    'O que você mais gostaria de tirar da sua rotina?',
    'Algumas mensagens acabam se perdendo',
    'De 10 a 30',
    'Temos preços definidos e também fazemos orçamentos',
    'Conduzir manualmente cada conversa até o fechamento',
  ]) {
    assert.match(app, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.equal(
    buildDiagnosisResult(['demora', 'volume-10-30', 'preco-variavel', 'responder']).focus,
    'Resposta rápida + preparação de orçamento',
  );
  assert.equal(
    buildDiagnosisResult(['qualificacao', 'volume-30-60', 'preco-fixo', 'acompanhar-intencao']).focus,
    'Priorizar quem está mais perto de comprar',
  );
  assert.equal(
    buildDiagnosisResult(['fechamento', 'volume-ate-10', 'preco-fixo', 'conduzir-fechamento']).focus,
    'Atendimento + avanço até a compra',
  );
});

test('diagnostic sends the contextual WhatsApp handoff to the official Pulso number', () => {
  const html = readIndex();
  const answers = ['demora', 'volume-10-30', 'preco-variavel', 'orcamento-rotina'];
  const message = buildDiagnosisMessage(answers);
  const url = buildWhatsAppUrl(message, '5513991597588');

  assert.match(html, /<body data-whatsapp-number="5513991597588">/);
  assert.match(message, /demora para responder/i);
  assert.match(message, /10 a 30 contatos por dia/i);
  assert.match(message, /dependem de orçamento/i);
  assert.match(message, /coletar informações para orçamento/i);
  assert.match(url, /^https:\/\/wa\.me\/5513991597588\?text=/);
  assert.match(decodeURIComponent(url), /Fiz o diagnóstico da Pulso/);
});

test('security, onboarding, FAQ and final CTA use the approved simple commercial language', () => {
  const html = readIndex();
  const app = read('app.js');
  const security = html.slice(html.indexOf('id="seguranca"'), html.indexOf('id="como-comecar"'));
  const onboarding = html.slice(html.indexOf('id="como-comecar"'), html.indexOf('id="duvidas"'));
  const faq = html.slice(html.indexOf('id="duvidas"'), html.indexOf('</main>'));
  const footer = html.slice(html.indexOf('<footer'));

  assert.equal((security.match(/class="security-card/g) || []).length, 4);
  for (const copy of [
    'Ela atende sozinha, mas quem manda continua sendo você.',
    'Não promete qualquer coisa.',
    'Você continua no controle.',
    'Quando precisa de uma pessoa, ela sabe parar.',
    'Cada empresa no seu lugar.',
    'Comprovante não é confirmação de pagamento.',
    'Pulso em silêncio',
  ]) {
    assert.match(security, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(security, /tenant|handoff|IA_ACTIVE|auditoria/i);

  assert.equal((onboarding.match(/class="onboarding-card/g) || []).length, 4);
  for (const copy of [
    'Não é só ligar um bot. Primeiro a Pulso aprende como sua empresa trabalha.',
    'A gente entende seu negócio',
    'Preparamos a Pulso',
    'Testamos junto com você',
    'Começamos o atendimento',
    'Nada vai para seus clientes sem passar por validação primeiro.',
    'Piloto acompanhado',
    'Valor sob consulta',
    'Quero ver funcionando no meu negócio',
  ]) {
    assert.match(onboarding, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(onboarding, /class="pricing-card|data-billing=|Piloto<|Equipe<|Escala</);

  const faqButtons = [...faq.matchAll(/<button[^>]*class="faq-question"[^>]*>/g)].map((match) => match[0]);
  assert.equal(faqButtons.length, 9, 'expected exactly nine approved FAQ controls');
  for (const question of [
    'A Pulso funciona no meu próprio WhatsApp?',
    'Ela consegue falar do jeito da minha empresa?',
    'Ela entende áudio, foto e documentos?',
    'E se meu preço depender de orçamento?',
    'O que acontece quando eu ou alguém da equipe assume a conversa?',
    'Ela pode confirmar um PIX sozinha?',
    'Posso adicionar pessoas da minha equipe?',
    'O que acontece fora do horário de atendimento?',
    'A Pulso substitui minha equipe?',
  ]) {
    assert.match(faq, new RegExp(question.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(faq, /Não\. A Pulso pode enviar a cobrança, receber o comprovante e organizar o pedido/);

  assert.match(footer, /Quer ver como isso funcionaria na sua empresa\?/);
  assert.match(footer, /Conte um pouco sobre seu atendimento e a gente mostra por onde a Pulso poderia começar\./);
  assert.match(footer, /Quero ver funcionando no meu negócio/);
  assert.match(footer, /data-whatsapp-cta/);
  assert.match(footer, /href="https:\/\/wa\.me\/5513991597588"/);
  assert.doesNotMatch(footer, /Enquanto você trabalha, seu WhatsApp continua vendendo|Faça o diagnóstico e veja por onde o vendedor virtual começaria/);
  assert.match(app, /function initWhatsAppCtas\(\)/);
  assert.match(app, /Oi! Vi a Pulso e queria entender como funcionaria no meu negócio\./);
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
