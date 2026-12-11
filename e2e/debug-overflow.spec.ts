import { expect, test } from '@playwright/test';

const SEED = { email: 'daniel-e2e@example.test', password: 'segredo-teste' };

test('debug overflow', async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/');
    await page.getByLabel('E-mail').fill(SEED.email);
    await page.getByLabel('Senha').fill(SEED.password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    await page.goto('/#hoje');
    await page.waitForTimeout(2500);
    const result = await page.evaluate(() => {
      const vw = window.innerWidth;
      const out: string[] = [];
      document.querySelectorAll('*').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (r.right > vw + 1 || r.left < -1) {
          const cls = typeof el.className === 'string' ? el.className : '';
          const path: string[] = [];
          let node: Element | null = el;
          for (let i = 0; i < 4 && node; i += 1) {
            path.unshift(
              node.tagName.toLowerCase() +
                (typeof node.className === 'string' && node.className.trim()
                  ? '.' + node.className.trim().split(/\s+/).join('.')
                  : ''),
            );
            node = node.parentElement;
          }
          out.push(
            `${path.join('>')} left=${Math.round(r.left)} right=${Math.round(r.right)} w=${Math.round(r.width)} text="${(el.textContent ?? '').trim().slice(0, 30)}"`,
          );
        }
      });
      return { vw, scrollW: document.documentElement.scrollWidth, out: out.slice(0, 20) };
    });
    console.log(width, JSON.stringify(result, null, 2));
    if (width === 390) {
      await page.screenshot({
        path: 'C:/Users/Bryan/AppData/Local/Temp/opencode/app-hoje-390.png',
        fullPage: false,
      });
    }
  }
});
