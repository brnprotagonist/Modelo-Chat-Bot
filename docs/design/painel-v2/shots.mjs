import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const prints = path.join(here, 'prints');
const index = pathToFileURL(path.join(here, 'index.html')).href;

const shots = [
  { screen: 'hoje', width: 1440, height: 1000, fullPage: true },
  { screen: 'conversas', width: 1440, height: 900, fullPage: false },
  { screen: 'assistente', width: 1440, height: 1000, fullPage: true },
  { screen: 'hoje', width: 390, height: 844, fullPage: true },
  { screen: 'conversas', width: 390, height: 844, fullPage: false },
  { screen: 'assistente', width: 390, height: 844, fullPage: true },
];

await mkdir(prints, { recursive: true });

const browser = await chromium.launch();
let failures = 0;

for (const shot of shots) {
  const context = await browser.newContext({
    viewport: { width: shot.width, height: shot.height },
    deviceScaleFactor: 1,
    locale: 'pt-BR',
  });
  const page = await context.newPage();
  await page.goto(`${index}?print=1#${shot.screen}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector(`#screen-${shot.screen}`, { state: 'visible' });

  if (shot.screen === 'conversas' && shot.width < 768) {
    await page.click('.conv-item[data-conv="carla"]');
  }

  if (shot.screen === 'assistente' && shot.width >= 768) {
    await page.fill('#testInput', 'Vocês instalam em Mogi das Cruzes?');
    await page.click('#testForm button[type="submit"]');
    await page.waitForSelector('#waTyping:not([hidden])');
    await page.waitForTimeout(450);
  }

  await page.waitForTimeout(250);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) {
    failures += 1;
    console.error(`overflow horizontal: ${shot.screen}-${shot.width} (${overflow}px)`);
  }

  const file = path.join(prints, `${shot.screen}-${shot.width}.png`);
  await page.screenshot({ path: file, fullPage: shot.fullPage, animations: 'disabled' });
  console.log(
    `ok ${path.relative(here, file)} ${shot.width}x${shot.height}${shot.fullPage ? ' (página inteira)' : ''}`,
  );
  await context.close();
}

await browser.close();

if (failures > 0) {
  console.error(`${failures} tela(s) com rolagem horizontal.`);
  process.exit(1);
}
console.log(`${shots.length} prints gerados em docs/design/painel-v2/prints/`);
