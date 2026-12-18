import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');

type Gate = {
  /** Teste grátis vencido: o worker silencia a IA. */
  expired: boolean;
  allowsAi: boolean;
  aiEnabled?: boolean;
};

/** Progresso do assistente com o portão da IA no estado pedido. */
async function mockAiGate(page: Page, gate: Gate | (() => Gate)) {
  const read = typeof gate === 'function' ? gate : () => gate;
  await page.route('**/api/setup-assistant', (route) => {
    const current = read();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        selfService: true,
        step: current.allowsAi ? 'done' : 'subscribe_connect',
        billingEnabled: false,
        facts: {
          assistantExplained: true,
          assistantPublished: true,
          questionsTested: 3,
          simulatorTested: true,
          subscriptionActive: false,
          subscriptionAllowsAi: current.allowsAi,
          whatsappConnected: true,
          aiEnabled: current.aiEnabled ?? true,
          firstConversation: true,
          trial: {
            startedAt: '2026-11-01T12:00:00.000Z',
            endsAt: '2026-11-08T12:00:00.000Z',
            active: !current.expired,
            expired: current.expired,
          },
        },
      }),
    });
  });
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
}

const paused = 'IA pausada · teste grátis vencido';

test('com o teste grátis vencido, Conversas e CRM dizem IA pausada com o motivo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockAiGate(page, { expired: true, allowsAi: false });
  await signIn(page);

  await page.goto('/#conversas');
  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: 'Métrica Cliente 3' })
    .click();

  const title = page.getByTestId('conversation-state-title');
  await expect(title).toHaveText(paused);
  await expect(page.locator('[data-testid="conversation-state-title"]')).not.toHaveText(
    'IA atendendo',
  );
  await expect(page.getByLabel('Contexto comercial')).toContainText('IA pausada');
  await expect(page.getByLabel('Contexto comercial')).toContainText(
    'A IA volta a responder quando a assinatura estiver em dia.',
  );

  await page.goto('/#crm');
  const card = page.locator('.crm-card').filter({ hasText: 'Métrica Cliente 3' });
  await expect(card).toContainText(paused);
  await expect(card).not.toContainText('IA ativa');
});

test('o aviso do teste grátis some no foco quando o teste volta a valer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  let gate: Gate = { expired: true, allowsAi: false };
  await mockAiGate(page, () => gate);
  await signIn(page);

  const banner = page.locator('[data-alert-kind="trial_expired"]');
  await expect(banner).toBeVisible();

  // O teste foi reiniciado no servidor: o foco da aba relê o fato sem recarregar.
  gate = { expired: false, allowsAi: true };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(banner).toHaveCount(0);
});

test('com a cobrança desligada a assinatura não oferece um Assinar ativo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockAiGate(page, { expired: true, allowsAi: false });
  await signIn(page);

  await page.goto('/#perfil/assinatura');
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(panel).toContainText('Seu teste grátis acabou. A IA está pausada.');
  await expect(panel).toContainText('Pagamento em breve · cobrança indisponível.');

  const assinar = panel.getByRole('button', { name: 'Assinar', exact: true });
  await expect(assinar).toBeDisabled();
  await expect(assinar).toHaveAttribute('data-variant', 'soft');
  await expect(panel.getByRole('button', { name: 'Gerar Pix', exact: true })).toHaveCount(0);
});
