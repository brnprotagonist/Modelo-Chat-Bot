import type { Page } from '@playwright/test';

export const tourScreens = ['hoje', 'conversas', 'crm', 'assistente', 'perfil'] as const;

/**
 * Specs que não são sobre o tour não podem ser cobertos por ele. A resposta
 * marca todas as telas como vistas; o e2e do tour usa o fluxo real.
 */
export async function disableTour(page: Page) {
  await page.route('**/api/tour', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ seen: tourScreens }),
        })
      : route.continue(),
  );
}
