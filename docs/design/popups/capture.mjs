/**
 * Prints do protótipo de "Adicionar serviço" e "Ligar a IA" (issue #401).
 * Uso: node docs/design/popups/capture.mjs
 * Depende só de @playwright/test, já instalado no workspace.
 */
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, 'screens');
const url = (page) => pathToFileURL(join(here, page)).href;

const sizes = [
  { name: '1440', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
];

await mkdir(shots, { recursive: true });

const browser = await chromium.launch();

for (const size of sizes) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  // Adicionar serviço — lista
  await page.goto(url('adicionar-servico.html'));
  await page.screenshot({ path: join(shots, `adicionar-servico-fechado-${size.name}.png`) });

  // Adicionar serviço — painel preenchido pela IA
  await page.getByRole('button', { name: 'Adicionar serviço' }).click();
  await page.locator('#relato').fill('Agora faço depilação a laser por R$ 150');
  await page.getByRole('button', { name: 'Preencher com a IA' }).click();
  await page.locator('#nome').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#base')?.value === 'sessao');
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(shots, `adicionar-servico-preenchido-${size.name}.png`) });

  // Ligar a IA — primeiros passos
  await page.goto(url('ligar-ia.html'));
  await page.screenshot({ path: join(shots, `ligar-ia-fechado-${size.name}.png`) });

  // Ligar a IA — celebração
  await page.getByRole('button', { name: 'Ligar a IA' }).click();
  await page.getByRole('button', { name: 'Ligar a IA', exact: true }).last().click();
  await page.getByText('Seus clientes já podem ser atendidos').waitFor();
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(shots, `ligar-ia-comemoracao-${size.name}.png`) });

  await context.close();
}

await browser.close();
console.log(`Prints em ${shots}`);
