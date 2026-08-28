import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { configureWhatsAppIntegration, publishPlaybookVersion } from '@pulso/database';

const ROBINSON_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const PLAYBOOK_PATH = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const CATALOG_PATH = 'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    PILOT_OWNER_AUTH_SUBJECT: z.string().min(1),
    PILOT_OWNER_EMAIL: z.string().email(),
    PILOT_OWNER_DISPLAY_NAME: z.string().min(1).default('Daniel Prado'),
    PILOT_META_PHONE_NUMBER_ID: z.string().min(1).optional(),
    PILOT_PLAYBOOK_PUBLISHED_BY: z.string().min(1),
  })
  .parse(process.env);

await bootstrapRobinsonOwner(env.DATABASE_URL, {
  authSubject: env.PILOT_OWNER_AUTH_SUBJECT,
  email: env.PILOT_OWNER_EMAIL,
  displayName: env.PILOT_OWNER_DISPLAY_NAME,
});

const playbookMarkdown = await readFile(
  new URL(`../../../${PLAYBOOK_PATH}`, import.meta.url),
  'utf8',
);
await publishPlaybookVersion(env.DATABASE_URL, {
  tenantId: ROBINSON_TENANT_ID,
  version: '0.4',
  contentMarkdown: playbookMarkdown,
  sourceRefs: [PLAYBOOK_PATH, CATALOG_PATH],
  publishedBy: env.PILOT_PLAYBOOK_PUBLISHED_BY,
});

if (env.PILOT_META_PHONE_NUMBER_ID) {
  await configureWhatsAppIntegration(env.DATABASE_URL, {
    tenantId: ROBINSON_TENANT_ID,
    phoneNumberId: env.PILOT_META_PHONE_NUMBER_ID,
  });
}
