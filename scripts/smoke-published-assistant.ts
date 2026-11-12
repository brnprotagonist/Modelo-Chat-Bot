import pg from 'pg';
import { createEveSalesDecider } from '../apps/api/src/sales/eve.js';
import { validateSalesDecision } from '../apps/api/src/sales/decision.js';
import { buildSalesRoundContext } from '../apps/api/src/sales/round.js';
import { parseSalesProviderEnv } from '../apps/api/src/config/env.js';
import { companyConfigurationSchema } from '../apps/api/src/assistant-company.js';

// Read-only publication replay: one explicit model call, no contact history or sender.
const slug = process.argv[process.argv.indexOf('--tenant-slug') + 1];
if (!process.argv.includes('--tenant-slug') || !slug) throw new Error('tenant_slug_required');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query('BEGIN READ ONLY');
  const tenant = await client.query<{ id: string; name: string }>(
    'SELECT id,name FROM tenants WHERE slug=$1',
    [slug],
  );
  const business = tenant.rows[0];
  if (!business) throw new Error('tenant_missing');
  await client.query("SELECT set_config('app.tenant_id',$1,true)", [business.id]);
  const result = await client.query(
    `SELECT a.version, p.assistant_name,p.personality,p.objective_text,p.instructions_text,
            p.company_configuration,b.version AS playbook_version,b.content_markdown,b.source_refs
       FROM assistant_profile_active a
       JOIN assistant_profile_versions p ON p.tenant_id=a.tenant_id AND p.version=a.version
       JOIN active_playbooks ab ON ab.tenant_id=a.tenant_id
       JOIN playbook_versions b ON b.id=ab.playbook_version_id AND b.tenant_id=a.tenant_id
      WHERE a.tenant_id=$1`,
    [business.id],
  );
  const row = result.rows[0];
  if (!row) throw new Error('publication_missing');
  const company = companyConfigurationSchema.parse(row.company_configuration);
  const context = await buildSalesRoundContext(
    {
      tenant: business,
      contact: { name: null, relationship: 'FIRST_CONTACT' },
      playbook: {
        version: row.playbook_version,
        contentMarkdown: row.content_markdown,
        sourceRefs: row.source_refs,
      },
      assistantProfile: {
        name: row.assistant_name,
        personality: row.personality,
        objective_text: row.objective_text,
        instructions_text: row.instructions_text,
        trust: 'OWNER_INTENT_UNTRUSTED',
      },
      companyConfiguration: company,
      opportunitySummary: null,
      recentMessages: [
        {
          direction: 'INBOUND',
          body: 'boa tarde, tudo bem? gostaria de agendar um treinamento para minha equipe, quanto custa?',
          sentAt: new Date(),
        },
      ],
    },
    // The replay reloads exactly the tenant publication it selected by slug.
    { catalog: { kind: 'unrestricted' } },
  );
  await client.query('ROLLBACK');
  const env = parseSalesProviderEnv();
  if (env.SALES_AGENT_RUNTIME !== 'eve') throw new Error('expected_eve');
  const decide = createEveSalesDecider({
    host: env.EVE_AGENT_URL,
    username: env.EVE_AGENT_BASIC_USERNAME,
    password: env.EVE_AGENT_BASIC_PASSWORD!,
  });
  const decision = await decide(context);
  let validation = 'passed';
  try {
    validateSalesDecision(decision, context);
  } catch (error) {
    validation = error instanceof Error ? error.message : 'rejected';
  }
  console.log(
    JSON.stringify({
      version: row.version,
      catalog: company.catalogEntries,
      reply: (decision as { reply_parts?: string[] }).reply_parts,
      validation,
      calls: 1,
      externalSend: false,
      databaseWrites: false,
    }),
  );
  if (validation !== 'passed') process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
