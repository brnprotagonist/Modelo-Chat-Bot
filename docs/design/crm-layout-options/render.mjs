import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { log } from 'node:console';
const directory = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 1,
  });
  for (const option of ['a', 'b', 'c']) {
    await page.goto(pathToFileURL(join(directory, 'index.html')).href + '?option=' + option);
    await page.locator('.card').first().waitFor();
    if (
      await page.locator('.logo').evaluate((image) => !image.complete || image.naturalWidth === 0)
    )
      throw new Error('Logo não carregou');
    if (
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      )
    )
      throw new Error('Overflow na prévia desktop');
    await page.screenshot({ path: join(directory, 'opcao-' + option + '.png'), fullPage: true });
  }
  await page.getByRole('button', { name: 'Opção A', exact: true }).click();
  await page.getByRole('button', { name: 'Tema claro', exact: true }).click();
  await page.screenshot({ path: join(directory, 'opcao-a-clara.png'), fullPage: true });
  await page.getByRole('textbox', { name: 'Buscar contato' }).fill('Mariana');
  if ((await page.locator('.card:visible').count()) !== 1)
    throw new Error('Busca da prévia falhou');
  log('4 prévias renderizadas no Brave; logo, overflow, alternância e busca conferidos.');
} finally {
  await browser.close();
}
