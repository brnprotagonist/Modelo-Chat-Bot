import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const url = pathToFileURL(path.join(here, 'index.html')).href;
const browser = await chromium.launch();
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
};

// desktop
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${url}`, { waitUntil: 'load' });
check('Hoje abre por padrão', await page.isVisible('#screen-hoje'));

await page.click('.sidebar [data-nav="conversas"]');
check('navega para Conversas pelo menu', await page.isVisible('#paneList'));
check('3 painéis presentes', (await page.locator('.workspace .pane').count()) === 3);

await page.click('#collapseLeft');
check('botão recolhe a lista', (await page.getAttribute('#workspace', 'data-left')) === 'closed');
await page.keyboard.press('[');
check('tecla [ reabre a lista', (await page.getAttribute('#workspace', 'data-left')) === 'open');
await page.keyboard.press(']');
check(
  'tecla ] recolhe os detalhes',
  (await page.getAttribute('#workspace', 'data-right')) === 'closed',
);
await page.keyboard.press(']');
check(
  'tecla ] reabre os detalhes',
  (await page.getAttribute('#workspace', 'data-right')) === 'open',
);

check(
  'Conversas não tem caixa de envio',
  (await page
    .locator('#paneChat textarea, #paneChat input, #paneChat [contenteditable]')
    .count()) === 0,
);
check(
  'Conversas não tem assumir/devolver',
  (await page
    .locator('#paneChat button:has-text("Assumir"), #paneChat button:has-text("Devolver")')
    .count()) === 0,
);

const titleBefore = await page.textContent('#stateTitle');
await page.click('#cycleState');
await page.waitForTimeout(450);
const titleAfter = await page.textContent('#stateTitle');
check(
  'estado da conversa anima e muda',
  titleBefore !== titleAfter,
  `${titleBefore} -> ${titleAfter}`,
);

await page.click('.sidebar [data-nav="assistente"]');
check('navega para Meu Assistente', await page.isVisible('#interviewPane'));
check('indicador Salvo há 2 s', (await page.textContent('#saveText')).includes('Salvo há 2 s'));
await page.fill('#answer', 'Resposta alterada no teste.');
await page.waitForTimeout(1100);
check(
  'autosave volta para Salvo há 2 s',
  (await page.textContent('#saveText')).includes('Salvo há 2 s'),
);
const beforeExample = await page.inputValue('#answer');
await page.click('#useExample');
const afterExample = await page.inputValue('#answer');
check('Usar como base preenche o rascunho', beforeExample !== afterExample);

await page.fill('#testInput', 'Vocês instalam em Mogi?');
await page.click('#testForm button[type="submit"]');
await page.waitForSelector('#waTyping:not([hidden])');
check('teste mostra digitando…', await page.isVisible('#waTyping'));
await page.waitForTimeout(3200);
check('teste recebe resposta da IA', (await page.locator('.wa-msg.wa-out').count()) >= 3);

await page.click('#publishOpen');
check('publicar pede confirmação', await page.isVisible('#publishDialog'));
await page.click('#publishConfirm');
await page.waitForTimeout(400);
check(
  'publicação avança Primeiros passos',
  (await page.textContent('#stepsCount')).includes('3 de 6'),
);
check('publicação comemora', (await page.locator('#steps .confetti').count()) > 0);

// estados
await page.click('#protoToggle');
await page.click('[data-proto-state="vazio"]');
check('estado vazio alcançável', await page.isVisible('.screen-state .state-card'));
await page.click('#protoToggle');
await page.click('[data-proto-state="erro"]');
check('erro tem Tentar de novo', await page.isVisible('[data-state-action="retry"]'));
await page.click('[data-state-action="retry"]');
check('Tentar de novo recarrega', await page.isVisible('.skeleton-wrap'));
await page.waitForTimeout(2900);
check('carregamento resolve sozinho', (await page.locator('.screen-state').count()) === 0);
await page.click('#protoToggle');
await page.click('[data-proto-state="menu"]');
check('menu recolhido', (await page.getAttribute('body', 'data-menu')) === 'collapsed');
await page.click('#menuToggle');
check('menu expande de novo', (await page.getAttribute('body', 'data-menu')) === 'expanded');
await page.click('#tourStart');
check('tour com um destaque', await page.isVisible('#tour'));
await page.click('#tourNext');
check('tour fecha', await page.isHidden('#tour'));

const deskOverflow = await page.evaluate(
  () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
);
check('sem rolagem horizontal em 1440', deskOverflow <= 1, `${deskOverflow}px`);
await page.close();

// mobile
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
await mobile.goto(`${url}`, { waitUntil: 'load' });
check('barra inferior visível no celular', await mobile.isVisible('.mobilebar'));
const sideBox = await mobile.locator('.sidebar').boundingBox();
check('menu lateral fora da tela', sideBox.x < 0, `x=${sideBox.x}`);
await mobile.click('.mobilebar [data-nav="conversas"]');
check('navega pela barra inferior', await mobile.isVisible('#screen-conversas'));
await mobile.click('.conv-item[data-conv="carla"]');
check('abre conversa no celular', await mobile.isVisible('#paneChat'));
await mobile.click('#toggleRight');
check(
  'detalhes em gaveta no celular',
  (await mobile.getAttribute('#workspace', 'data-right')) === 'open',
);
await mobile.click('#collapseRight');
await mobile.click('#mobileMenu');
check('Menu abre a gaveta', (await mobile.getAttribute('body', 'data-drawer')) === 'open');
await mobile.click('#drawerScrim');
await mobile.waitForTimeout(250);
check('gaveta fecha', (await mobile.getAttribute('body', 'data-drawer')) === 'closed');

const mobOverflow = await mobile.evaluate(
  () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
);
check('sem rolagem horizontal em 390', mobOverflow <= 1, `${mobOverflow}px`);
await mobile.close();

await browser.close();
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram.`);
process.exit(failed.length ? 1 : 0);
