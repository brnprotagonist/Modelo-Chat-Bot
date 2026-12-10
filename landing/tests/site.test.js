const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildDiagnosisResult, buildDiagnosisMessage, buildWhatsAppUrl } = require('../app.js');

const landingDir = path.resolve(__dirname, '..');
const indexPath = path.join(landingDir, 'index.html');

function read(name) {
  return fs.readFileSync(path.join(landingDir, name), 'utf8');
}

function readIndex() {
  return fs.readFileSync(indexPath, 'utf8');
}

function section(html, startId, endId) {
  const start = html.indexOf(`id="${startId}"`);
  assert.ok(start > 0, `section ${startId} must exist`);
  const end = endId ? html.indexOf(`id="${endId}"`, start) : html.length;
  assert.ok(end > start, `section ${endId} must come after ${startId}`);
  return html.slice(start, end);
}

test('landing exposes current Open Graph and canonical metadata for WhatsApp link previews', () => {
  const html = readIndex();

  assert.match(html, /<html lang="pt-BR">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/pulso-ewb\.pages\.dev\/">/);
  assert.match(html, /<meta property="og:title" content="Pulso \| Atendimento inteligente">/);
  assert.match(html, /<meta property="og:description" content="[^"]+">/);
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/pulso-ewb\.pages\.dev\/">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/pulso-ewb\.pages\.dev\/assets\/pulso-share-whatsapp-20260916\.jpg">/);
  assert.match(html, /<meta property="og:image:secure_url" content="https:\/\/pulso-ewb\.pages\.dev\/assets\/pulso-share-whatsapp-20260916\.jpg">/);
  assert.match(html, /<meta property="og:image:type" content="image\/jpeg">/);
  assert.match(html, /<meta property="og:image:width" content="1200">/);
  assert.match(html, /<meta property="og:image:height" content="628">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /<meta name="twitter:title" content="[^"]+">/);
  assert.match(html, /<meta name="twitter:description" content="[^"]+">/);
  assert.match(html, /<meta name="twitter:image" content="https:\/\/pulso-ewb\.pages\.dev\/assets\/pulso-share-whatsapp-20260916\.jpg">/);
  assert.match(html, /<meta property="og:image:alt" content="[^"]+">/);
  assert.match(html, /<meta name="theme-color" content="#f8f7fc">/);
  assert.match(html, /<title>Pulso \| Atendimento inteligente<\/title>/);
  assert.equal(fs.existsSync(path.join(landingDir, 'assets', 'pulso-share-whatsapp-20260916.jpg')), true);
  assert.doesNotMatch(html, /R\$|preço a partir|por mês/i);
});

test('every published asset is referenced and no retired asset stays in the deploy folder', () => {
  const sources = readIndex() + read('app.js') + read('styles.css');
  const assets = fs.readdirSync(path.join(landingDir, 'assets'));

  for (const asset of assets) {
    assert.ok(sources.includes(`assets/${asset}`), `unreferenced asset: assets/${asset}`);
  }

  for (const retired of [
    'pulso-mark-online.svg',
    'pulso-mark-active.svg',
    'pulso-mark-success.svg',
    'pulso-wordmark-dark.svg',
    'pulso-share.png',
  ]) {
    assert.equal(
      fs.existsSync(path.join(landingDir, 'assets', retired)),
      false,
      `retired asset still published: assets/${retired}`,
    );
  }
});

test('retired loader, legacy header, theme switcher and panel sequence code is gone', () => {
  const html = readIndex();
  const app = read('app.js');
  const css = read('styles.css');
  const sources = [html, app, css];

  for (const dead of [
    'site-loader',
    'site-header',
    'theme-switcher',
    'data-theme',
    'data-panel',
    'data-parallax',
    'hero-stage',
    'resolveTheme',
    'refreshTheme',
  ]) {
    for (const source of sources) {
      assert.equal(source.includes(dead), false, `dead code still shipped: ${dead}`);
    }
  }

  assert.match(app, /function initNav\(\)/);
  assert.match(app, /function initFaq\(\)/);
  assert.match(app, /function initDiagnosis\(\)/);
});

test('landing page follows the approved section order of the new site', () => {
  const html = readIndex();
  const sectionIds = [...html.matchAll(/<section\b[^>]*>/g)]
    .map((match) => /id="([^"]+)"/.exec(match[0])?.[1] || 'hero');

  assert.deepEqual(sectionIds, [
    'topo',
    'produto',
    'como-funciona',
    'na-pratica',
    'diagnostico',
    'seguranca',
    'como-comecar',
    'funil',
    'integracoes',
    'duvidas',
    'final',
  ]);
});

test('hero keeps the light foundation, real panel routes and the example demo', () => {
  const html = readIndex();
  const hero = section(html, 'topo', 'produto');

  for (const copy of [
    'Seu WhatsApp',
    '24 horas por dia',
    'A Pulso responde seus clientes na hora, com o seu catálogo e as suas regras.',
    'Você configura conversando, testa e só depois liga.',
    'Marca horário no Google Agenda',
  ]) {
    assert.match(hero, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(hero, /class="iphone hero-ph" id="hero-phone"/);
  assert.match(hero, /id="seg" role="group"/);
  assert.match(hero, /data-i="0"/);
  assert.doesNotMatch(hero, /theme-switcher|site-loader|entrar\.html/);
  assert.match(hero, /href="https:\/\/pulsoadm\.dashblock\.fun\/cadastro"/);
  assert.match(html, /class="btn-line" href="https:\/\/pulsoadm\.dashblock\.fun\/">Entrar<\/a>/);
});

test('what Pulso does section matches the bento structure with honest copy', () => {
  const html = readIndex();
  const product = section(html, 'produto', 'como-funciona');

  assert.match(product, /class="sect" aria-labelledby="produto-title"/);
  assert.match(product, /Uma vendedora inteira dentro do seu WhatsApp/);
  for (const copy of [
    'Você explica, ela aprende',
    'A conversa não fica parada',
    'Do "oi" à venda, no automático',
    'Você continua no controle',
    'Cliente chama no WhatsApp',
    'Chama você para fechar',
    'Assumir conversa',
    'Pausar atendimento inteligente',
  ]) {
    assert.match(product, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.equal((product.match(/class="tile[ "]/g) || []).length, 4);
  assert.equal((product.match(/class="node/g) || []).length, 4);
  assert.doesNotMatch(product, /R\$|depoimento|avalia[çc][ãa]o de cliente|leads? quentes sem/i);
  assert.doesNotMatch(product, /data-count=|Conversas hoje<\/span>/);
});

test('how it works section pairs the steps with an example phone and the panel card', () => {
  const html = readIndex();
  const app = read('app.js');
  const how = section(html, 'como-funciona', 'na-pratica');

  assert.match(how, /class="sect sect-alt"/);
  assert.match(how, /role="tablist" aria-label="Passos do atendimento" id="how-steps"/);
  assert.equal((how.match(/class="step" type="button" role="tab"/g) || []).length, 4);
  for (const copy of [
    'O cliente chama no WhatsApp',
    'Ela responde com o que você ensinou',
    'Chama você quando a decisão é sua',
    'Você confirma o pagamento',
    'Preço, desconto e condição saem do catálogo e das regras da sua empresa. Nada inventado.',
    'Quem confirma o pagamento é uma pessoa autorizada.',
  ]) {
    assert.match(how, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(how, /id="how-phone"/);
  assert.match(how, /id="how-card" aria-live="polite"/);
  assert.match(how, /Exemplo de conversa/);
  assert.match(how, /O cliente vê assim|No seu painel/);
  assert.match(app, /const HOW_STEPS = \[/);
  assert.match(app, /function initHowDemo\(\)/);
  assert.match(app, /card\.innerHTML = `<div class="pcard">\$\{heroCardMarkup\(data\.card\)\}<\/div>`/);
});

test('WhatsApp demo is labeled as an example and uses illustrative data', () => {
  const html = readIndex();
  const app = read('app.js');
  const demo = section(html, 'na-pratica', 'diagnostico');

  assert.match(demo, /Exemplo de conversa/);
  assert.match(demo, /<strong>Exemplo ilustrativo\.<\/strong> Nome, serviço e horários são fictícios\./);
  assert.match(demo, /Não é uma conversa real\./);
  assert.match(demo, /id="example-phone"/);
  assert.equal((demo.match(/class="example-points"/g) || []).length, 1);
  for (const copy of [
    'Responde na hora',
    'Consulta a agenda antes de oferecer horário',
    'Não inventa preço nem condição',
    'Chama uma pessoa quando a decisão é sua',
  ]) {
    assert.match(demo, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(app, /const EXAMPLE_DEMO = \{/);
  assert.match(app, /function initExamplePhone\(\)/);
  assert.match(app, /Se esta conversa é um exemplo|Te espero na Clínica Aurora/);
  assert.doesNotMatch(demo, /R\$/);
});

test('three steps section explains the start without inventing plans or numbers', () => {
  const html = readIndex();
  const start = section(html, 'como-comecar', 'funil');

  assert.match(start, /Sua vendedora atendendo ainda hoje, em 3 passos/);
  assert.match(start, /Se você sabe explicar a empresa para uma funcionária nova, você sabe configurar a Pulso\./);
  assert.equal((start.match(/class="three-item"/g) || []).length, 3);

  for (const copy of [
    'Conecte o seu WhatsApp',
    'Explique o seu negócio',
    'Teste e ligue a Pulso',
    'Conectado',
    'Atendimento inteligente',
    'Começar agora',
  ]) {
    assert.match(start, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.doesNotMatch(start, /R\$|7 dias grátis|plano|preço|Piloto acompanhado|Valor sob consulta/i);
  assert.equal((start.match(/class="cta" href="https:\/\/pulsoadm\.dashblock\.fun\/cadastro"/g) || []).length, 1);
});

test('landing page never publishes price, testimonials or the word Playbook', () => {
  const html = readIndex();

  assert.equal((html.match(/R\$/g) || []).length, 0, 'no price may appear on the public site');
  assert.equal((html.match(/Playbook/gi) || []).length, 0, 'the word Playbook never appears in the interface');
  for (const banned of ['+400', '% mais vendas', '7 dias grátis', 'negócios já usam', 'depoimento', 'case de sucesso']) {
    assert.equal(html.includes(banned), false, `found banned claim: ${banned}`);
  }
});

test('diagnostic uses the approved four questions and returns a useful starting point', () => {
  const html = readIndex();
  const app = read('app.js');
  const diag = section(html, 'diagnostico', 'seguranca');

  for (const copy of [
    'Diagnóstico rápido',
    'Onde seu WhatsApp está deixando clientes esperando?',
    'Responda quatro perguntas rápidas e veja por onde a Pulso poderia começar no seu atendimento.',
  ]) {
    assert.match(diag, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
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

test('security section stays in the light theme with the approved copy', () => {
  const html = readIndex();
  const security = section(html, 'seguranca', 'como-comecar');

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
  assert.doesNotMatch(security, /R\$|tenant|handoff|IA_ACTIVE|auditoria/i);
});

test('sales funnel shows every stage without invented names or prices', () => {
  const html = readIndex();
  const funnel = section(html, 'funil', 'integracoes');

  assert.match(funnel, /class="sect" aria-labelledby="funil-title"/);
  assert.match(funnel, /Cada conversa vira um cartão\./);
  assert.match(funnel, /A IA move/);
  assert.equal((funnel.match(/class="funil-col"/g) || []).length, 5);
  for (const stage of ['Novo', 'Em atendimento', 'Orçamento enviado', 'Comprovante', 'Comprou']) {
    assert.match(funnel, new RegExp(`<h4>${stage}</h4>`));
  }

  assert.match(
    funnel,
    /<p class="vis-note"><strong>Exemplo ilustrativo\.<\/strong> Sem nomes, valores ou conversas reais\.<\/p>/,
  );
  assert.equal((funnel.match(/class="cta" href="https:\/\/pulsoadm\.dashblock\.fun\/cadastro"/g) || []).length, 1);
  assert.doesNotMatch(funnel, /R\$/);
  for (const name of ['Ana Beatriz', 'Thiago Nunes', 'Fernanda Rocha', 'Camila Duarte', 'Luciana Prado']) {
    assert.equal(funnel.includes(name), false, `invented customer name: ${name}`);
  }
});

test('Google Agenda section explains the unverified app warning honestly', () => {
  const html = readIndex();
  const agenda = section(html, 'integracoes', 'duvidas');

  assert.match(agenda, /class="sect sect-alt" aria-labelledby="integracoes-title"/);
  assert.match(agenda, /Integração com o <span class="hl">Google Agenda<\/span>|Ela consulta a agenda e <span class="hl">marca sozinha<\/span>/);
  assert.equal((agenda.match(/class="icard"/g) || []).length, 4);
  for (const copy of [
    'Só oferece horário livre',
    'Evento completo',
    'Você fica sabendo',
    'Serve para qualquer agenda',
    'O Google não verificou este app',
    'Isso é esperado enquanto o acesso está em validação',
    'Avançado',
    'Acessar Pulso (não seguro)',
    'Não pede acesso a e-mails, Drive ou contatos.',
    'Imagens ilustrativas.',
  ]) {
    assert.match(agenda, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(agenda, /href="https:\/\/myaccount\.google\.com\/permissions"/);
  assert.doesNotMatch(agenda, /certificad[oa]|selo de verifica|Google verificado|verificad[oa] pelo Google/i);
  assert.doesNotMatch(agenda, /R\$/);
});

test('FAQ is an accessible disclosure driven by buttons and aria-expanded', () => {
  const html = readIndex();
  const app = read('app.js');
  const faq = section(html, 'duvidas', 'final');
  const toggles = [...faq.matchAll(/<button[^>]*class="faq-toggle"[^>]*>/g)].map((match) => match[0]);

  assert.equal(toggles.length, 10, 'expected ten FAQ disclosures');
  for (const toggle of toggles) {
    const id = /id="([^"]+)"/.exec(toggle)?.[1];
    const controls = /aria-controls="([^"]+)"/.exec(toggle)?.[1];
    assert.ok(id, 'FAQ button needs an id');
    assert.ok(controls, 'FAQ button needs aria-controls');
    assert.match(toggle, /type="button"/);
    assert.match(toggle, /aria-expanded="false"/);
    assert.match(faq, new RegExp(`<div class="faq-answer" id="${controls}" role="region" aria-labelledby="${id}" hidden>`));
  }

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
    'Como funciona a conexão com o Google Agenda?',
  ]) {
    assert.match(faq, new RegExp(question.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(faq, /Não\. A Pulso pode enviar a cobrança, receber o comprovante e organizar o pedido/);
  assert.match(app, /function initFaq\(\)/);
  assert.match(app, /querySelectorAll\('\.faq-toggle'\)/);
  assert.match(app, /button\.addEventListener\('keydown'/);
  assert.match(app, /event\.key === 'Escape'/);
  assert.match(app, /function initDiagnosis\(\)/);
});

test('final call to action and footer point only to real routes and sections', () => {
  const html = readIndex();
  const app = read('app.js');
  const finalCta = html.slice(html.indexOf('<section id="final"'), html.indexOf('<footer'));
  const footer = html.slice(html.indexOf('<footer'));

  assert.match(finalCta, /Seu próximo cliente vai chamar hoje\./);
  assert.match(finalCta, /Quem vai responder\?/);
  assert.match(finalCta, /href="https:\/\/pulsoadm\.dashblock\.fun\/cadastro">Testar grátis<\/a>/);
  assert.match(finalCta, /class="cta cta-light"/);

  for (const link of [
    'https://pulsoadm.dashblock.fun/',
    'https://pulsoadm.dashblock.fun/cadastro',
    'https://wa.me/5513991597588',
    'href="#produto"',
    'href="#como-funciona"',
    'href="#funil"',
    'href="#integracoes"',
    'href="#duvidas"',
  ]) {
    assert.match(footer, new RegExp(link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(footer, /data-whatsapp-cta/);
  assert.match(footer, /src="assets\/pulso-wordmark-light\.svg" alt="Pulso"/);
  assert.match(app, /function initWhatsAppCtas\(\)/);
  assert.doesNotMatch(html, /data-theme="dark"|theme-switcher|site-loader/);
});

test('D16 sections move between 140 and 220 ms and honour reduced motion', () => {
  const css = read('styles.css').toLowerCase();

  for (const pattern of [
    '.faq-icon::before',
    '.pills span',
    '.foot-in a',
    '.faq-item',
  ]) {
    assert.ok(css.includes(pattern), `${pattern} must be styled`);
  }

  const d16 = css.slice(css.indexOf('d16 · funil, google agenda'));
  assert.ok(d16.length > 0);
  assert.match(d16, /transition:[^;]*var\(--ui-duration-(fast|enter|pop)\)/);
  const durations = [...d16.matchAll(/(?:transition|animation)[^;]*?(\d{2,4})ms/g)].map((match) => Number(match[1]));
  for (const duration of durations) {
    assert.ok(duration >= 140 && duration <= 220, `D16 motion outside 140-220ms: ${duration}ms`);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?transition-duration:\s*\.01ms!important/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation-duration:\s*\.01ms!important/);
});

test('in-page navigation and footer links only point to sections that exist', () => {
  const html = readIndex();
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
  const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);

  assert.ok(anchors.length >= 8, 'expected the nav and footer anchors');
  for (const anchor of anchors) {
    assert.ok(ids.has(anchor), `dead in-page anchor: #${anchor}`);
  }
  assert.equal(anchors.includes('painel'), false);
});

test('light foundation uses the panel tokens and the Pulso purple', () => {
  const css = read('styles.css').toLowerCase();

  for (const token of [
    '--ui-page-bg: #f6f7f9',
    '--ui-surface: #ffffff',
    '--ui-text: #17212b',
    '--ui-brand: #6e58a8',
    '--ui-brand-ink: #5b4794',
    '--ui-duration-fast: 140ms',
    '--ui-duration-pop: 220ms',
    '--ui-ease-out: cubic-bezier(0.22, 1, 0.36, 1)',
    '--site-light: #f8f7fc',
  ]) {
    assert.match(css, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(css, /body\s*\{\s*background:\s*var\(--site-light\)/);
});

test('motion stays inside the approved range and stops under reduced motion', () => {
  const css = read('styles.css');

  for (const duration of ['180ms', '200ms']) {
    assert.match(css, new RegExp(`${duration} var\\(--ui-ease-out\\)`));
  }
  assert.doesNotMatch(css, /transition:[^;]*\b(3|4|5|6|7|8|9)\d{2}ms[^;]*var\(--ui-ease-out\)/);

  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\*/);
  assert.match(reduced, /transition-duration:\s*\.01ms!important/);
  assert.match(reduced, /animation-duration:\s*\.01ms!important/);
});

test('scroll reveals replay after elements leave the viewport', () => {
  const app = read('app.js');
  assert.match(app, /classList\.toggle\(['"]is-visible['"],\s*entry\.isIntersecting\)/);
  assert.doesNotMatch(app, /observer\.unobserve\(entry\.target\)/);
});

test('Pulso brand follows the approved master wordmark and transparent robot P mark', () => {
  const html = readIndex();
  const mark = fs.readFileSync(path.join(landingDir, 'assets/pulso-mark.svg'), 'utf8');
  const wordmark = fs.readFileSync(path.join(landingDir, 'assets/pulso-wordmark-light.svg'), 'utf8');

  assert.doesNotMatch(mark, /id="bg"/i, 'the P mark must not have a badge background');
  assert.match(mark, /data-master="pulso-2026-08-27"/);

  assert.match(wordmark, /data-master="pulso-2026-08-27"/);
  assert.match(wordmark, /data-letter="p"/, 'the wordmark must include the Pulso P');
  assert.match(wordmark, /data-letter="o"/);

  assert.match(html, /<title>Pulso \| Atendimento inteligente<\/title>/);
  assert.match(html, /rel="icon" href="assets\/pulso-mark\.svg"/);
  assert.match(html, /class="nav-brand" href="#topo"/);
  assert.match(html, /src="assets\/pulso-wordmark-light\.svg" alt="Pulso"/);
  assert.doesNotMatch(html, /Modelo Chat Bot|class="brand-mark-image"/);
  assert.equal((html.match(/src="assets\/pulso-wordmark-light\.svg"/g) || []).length, 2);
});

test('preview has no external font dependency or missing favicon request', () => {
  const html = readIndex();
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(html, /<link rel="icon" href="assets\/pulso-mark\.svg" type="image\/svg\+xml">/);
  assert.match(html, /fonts\/plus-jakarta-sans-latin-wght-normal\.woff2/);
  assert.equal(fs.existsSync(path.join(landingDir, 'assets/pulso-mark.svg')), true);
});

test('landing README documents repeatable preview and validation commands', () => {
  const readmePath = path.join(landingDir, 'README.md');
  assert.equal(fs.existsSync(readmePath), true, 'landing/README.md must exist');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.match(readme, /python3 -m http\.server 4173 -d landing/);
  assert.match(readme, /node --test landing\/tests\/site\.test\.js/);
});
