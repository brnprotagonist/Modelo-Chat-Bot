import { expect, test, type Page } from '@playwright/test';

/**
 * Prova de encaixe: nenhum texto vaza da própria caixa, nenhum elemento sai da
 * bolha (cartão, pílula, balão) onde está e nenhum irmão de um flex ou grid
 * cobre o outro. Percorre cada tela do painel, o tour do Meu Assistente e o
 * cadastro de serviço em celular e desktop.
 */
test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const WIDTHS = [390, 1280, 1440] as const;
const TOUR_REPLAY_EVENT = 'pulso:tour-replay';
const SEED = { email: 'daniel-e2e@example.test', password: 'segredo-teste' };

const SURFACES = [
  '/#hoje',
  '/#conversas',
  '/#crm',
  '/#assistente',
  '/#perfil/dados',
  '/#perfil/whatsapp',
  '/#perfil/integracoes',
  '/#perfil/produtos',
  '/#perfil/assistente',
  '/#perfil/pagamento',
  '/#perfil/equipe',
  '/#perfil/privacidade',
  '/#perfil/assinatura',
  '/#minha-conta',
];

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(SEED.email);
  await page.getByLabel('Senha', { exact: true }).fill(SEED.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function waitReady(page: Page) {
  await page.waitForFunction(
    () =>
      !document.querySelector('[aria-busy="true"]') &&
      !document.querySelector('.ui-skeleton, .profile-skeleton, .today-queue-skeleton'),
    undefined,
    { timeout: 30_000 },
  );
  // Animações de entrada terminam antes da medida.
  await page.waitForTimeout(400);
}

/** Lista os desencaixes visíveis na tela atual. */
export async function fitIssues(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found = new Set<string>();
    const describe = (element: Element) => {
      const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30);
      const classes =
        typeof element.className === 'string'
          ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.')
          : '';
      return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ''}${text ? ` "${text}"` : ''}`;
    };
    // Recolhido num <details> fechado, o conteúdo não é visível: o Chrome o
    // esconde com content-visibility, mas o retângulo segue o tamanho que ele
    // teria aberto (fora da bolha recolhida). O <summary> continua visível.
    const inClosedDetails = (element: Element) => {
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        if (!(ancestor instanceof HTMLDetailsElement) || ancestor.open) continue;
        const summary = ancestor.querySelector(':scope > summary');
        if (!summary?.contains(element)) return true;
      }
      return false;
    };
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 2 &&
        rect.height > 2 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity) > 0.05 &&
        !element.closest('.sr-only, [aria-hidden="true"] .sr-only') &&
        !inClosedDetails(element)
      );
    };
    const scrolls = (style: CSSStyleDeclaration) =>
      /(auto|scroll)/.test(style.overflowX) || /(auto|scroll)/.test(style.overflowY);
    const bubble = (element: Element) => {
      const style = getComputedStyle(element);
      const painted =
        (style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent') ||
        style.backgroundImage !== 'none' ||
        parseFloat(style.borderTopWidth) > 0 ||
        style.boxShadow !== 'none';
      return painted && parseFloat(style.borderTopLeftRadius) >= 8;
    };
    const roots = Array.from(
      document.querySelectorAll('main, [role="dialog"], .ui-popup, .tour-overlay'),
    );
    const elements = new Set<Element>();
    for (const root of roots)
      for (const element of root.querySelectorAll('*')) elements.add(element);

    for (const element of elements) {
      if (!visible(element) || element instanceof SVGElement) continue;
      const style = getComputedStyle(element);
      if (style.position === 'fixed') continue;
      const rect = element.getBoundingClientRect();

      // 1. Texto maior que a própria caixa (sem reticências de propósito).
      const ownText = Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      if (
        ownText &&
        !style.display.startsWith('inline') &&
        style.display !== 'contents' &&
        style.textOverflow !== 'ellipsis' &&
        !scrolls(style) &&
        !(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
        element.scrollWidth > element.clientWidth + 2
      ) {
        found.add(`texto vaza da caixa: ${describe(element)}`);
      }

      // 2. Elemento fora da bolha (cartão, pílula, balão) que o contém.
      if (style.position !== 'absolute') {
        let parent = element.parentElement;
        while (parent && !bubble(parent)) {
          if (scrolls(getComputedStyle(parent))) break;
          parent = parent.parentElement;
        }
        if (parent && bubble(parent) && !scrolls(getComputedStyle(parent))) {
          const box = parent.getBoundingClientRect();
          const out =
            rect.left < box.left - 1.5 ||
            rect.right > box.right + 1.5 ||
            rect.top < box.top - 1.5 ||
            rect.bottom > box.bottom + 1.5;
          if (out) found.add(`fora da bolha: ${describe(element)} em ${describe(parent)}`);
        }
      }

      // 3. Irmãos de flex ou grid que se cobrem.
      if (/(flex|grid)/.test(style.display)) {
        const children = Array.from(element.children).filter((child) => {
          const childStyle = getComputedStyle(child);
          return (
            visible(child) &&
            childStyle.position !== 'absolute' &&
            childStyle.position !== 'fixed' &&
            !(child instanceof SVGElement)
          );
        });
        for (let first = 0; first < children.length; first += 1) {
          for (let second = first + 1; second < children.length; second += 1) {
            const one = children[first]!.getBoundingClientRect();
            const two = children[second]!.getBoundingClientRect();
            const width = Math.min(one.right, two.right) - Math.max(one.left, two.left);
            const height = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
            if (width > 2 && height > 2)
              found.add(
                `sobreposição: ${describe(children[first]!)} × ${describe(children[second]!)}`,
              );
          }
        }
      }
    }
    return Array.from(found);
  });
}

for (const width of WIDTHS) {
  test(`painel sem desencaixe em ${width}px`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: width < 1000 ? 820 : 1000 });
    await signIn(page);
    const report: string[] = [];
    for (const path of SURFACES) {
      await page.goto(path);
      await waitReady(page);
      // O consumo técnico nasce recolhido ("Ver consumo técnico"): abre para
      // o encaixe medir o conteúdo visível, como antes ele ser recolhido.
      const technicalSummary = page.locator('.ai-usage-details > summary');
      if (await technicalSummary.isVisible().catch(() => false)) {
        await technicalSummary.click();
        await page.waitForTimeout(400);
      }
      for (const issue of await fitIssues(page)) report.push(`${path} ${width}px · ${issue}`);
    }

    // Tour do Meu Assistente: cada passo com o destaque e o balão.
    await page.goto('/#assistente');
    await waitReady(page);
    // Mesmo evento do item "Rever o tour" do menu do perfil.
    await page.evaluate((name) => window.dispatchEvent(new Event(name)), TOUR_REPLAY_EVENT);
    const balloon = page.locator('.tour-balloon');
    if (
      await balloon.waitFor({ timeout: 5_000 }).then(
        () => true,
        () => false,
      )
    ) {
      for (let step = 1; step <= 4; step += 1) {
        await page.waitForTimeout(450);
        for (const issue of await fitIssues(page))
          report.push(`tour passo ${step} ${width}px · ${issue}`);
        const next = page.locator('.tour-balloon').getByRole('button', { name: /^Próximo$/ });
        if (!(await next.isVisible().catch(() => false))) break;
        await next.click();
      }
    }

    console.log(`encaixes ${width}px:\n${report.join('\n') || 'nenhum'}`);
    expect(report, `desencaixes em ${width}px`).toEqual([]);
  });
}
