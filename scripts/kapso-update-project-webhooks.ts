/**
 * Confere os webhooks de projeto das contas Kapso que a Pulso gerencia e
 * mostra quais deixaram de assinar algum dos 9 eventos do canal.
 *
 * É dry-run por padrão. `--apply` atualiza a lista de eventos e fixa payload
 * v2; contas reais só com autorização do Brian.
 *
 * Env (somente):
 *   KAPSO_PROJECT_ACCOUNTS_JSON  [{"label": "...", "apiKey": "..."}, ...]
 *   KAPSO_API_BASE_URL           padrão https://api.kapso.ai/platform/v1
 */
import {
  accountsFromEnv,
  createKapsoWebhookAdminClient,
  runProjectWebhookUpdate,
} from '../apps/api/src/kapso/project-webhooks.js';

const USAGE = `uso: tsx scripts/kapso-update-project-webhooks.ts [--apply]

Sem --apply nada é escrito: o script só lista os webhooks de projeto que não
assinam os 9 eventos do canal. --apply atualiza os eventos e fixa payload v2.

KAPSO_PROJECT_ACCOUNTS_JSON=[{"label":"...","apiKey":"..."}] (obrigatória)
KAPSO_API_BASE_URL (opcional; padrão https://api.kapso.ai/platform/v1)`;

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== '--apply' && arg !== '--help');
if (unknown.length > 0) {
  console.error(`argumento desconhecido: ${unknown.join(', ')}\n\n${USAGE}`);
  process.exit(2);
}
if (args.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}

try {
  const accounts = accountsFromEnv();
  const baseUrl = process.env.KAPSO_API_BASE_URL?.trim() || 'https://api.kapso.ai/platform/v1';
  await runProjectWebhookUpdate({
    client: createKapsoWebhookAdminClient(baseUrl),
    accounts,
    apply: args.includes('--apply'),
  });
  process.exit(0);
} catch (error) {
  console.error(
    `kapso-update-project-webhooks: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
