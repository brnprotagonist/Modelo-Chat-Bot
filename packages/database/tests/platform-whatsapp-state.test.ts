import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createPlatformStore } from '../src/platform.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const connectedTenantId = 'd9d9d9d9-d9d9-49d9-89d9-d9d9d9d9d9d1';
const attentionTenantId = 'd9d9d9d9-d9d9-49d9-89d9-d9d9d9d9d9d2';
const disconnectedTenantId = 'd9d9d9d9-d9d9-49d9-89d9-d9d9d9d9d9d3';
const neverTenantId = 'd9d9d9d9-d9d9-49d9-89d9-d9d9d9d9d9d4';
const allTenantIds = [connectedTenantId, attentionTenantId, disconnectedTenantId, neverTenantId];
// Mesmo subject dos demais testes de plataforma: o banco compartilhado só
// permite um PLATFORM_ADMIN ativo (platform_admins_single_active_idx), então
// reusar o admin existente evita a segunda linha ativa.
const platformAdminSubject = 'auth-platform-admin';
const nonAdminSubject = 'auth-platform-whatsapp-state-non-admin';
const password = 'platform-whatsapp-state-test';

describeWithDatabase('platform tenants whatsapp state', () => {
  let admin: Pool;
  let rlsPool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES
         ($1, 'platform@example.test', 'Pulso Platform'),
         ($2, 'platform-whatsapp-state-non-admin@example.test', 'Sem Autoridade')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdminSubject, nonAdminSubject],
    );
    // Limpa o resto da versão anterior deste arquivo e qualquer outro admin
    // ativo deixado por outro teste no mesmo banco antes de ativar o nosso.
    await admin.query(
      `DELETE FROM platform_admins WHERE auth_subject = 'auth-platform-whatsapp-state-admin'`,
    );
    await admin.query(
      `UPDATE platform_admins SET is_active = false WHERE auth_subject <> $1 AND is_active`,
      [platformAdminSubject],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdminSubject],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name, operational_status) VALUES
         ($1, 'platform-whatsapp-state-connected', 'WhatsApp Conectado', 'ACTIVE'),
         ($2, 'platform-whatsapp-state-attention', 'WhatsApp Atenção', 'ACTIVE'),
         ($3, 'platform-whatsapp-state-disconnected', 'WhatsApp Desconectado', 'ACTIVE'),
         ($4, 'platform-whatsapp-state-never', 'WhatsApp Nunca', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE
       SET slug = EXCLUDED.slug, name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      allTenantIds,
    );
    // Cada execução recria as integrações do zero: o estado vem da linha, não de resto de teste anterior.
    await admin.query(`DELETE FROM whatsapp_integrations WHERE tenant_id = ANY($1)`, [
      allTenantIds,
    ]);
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id, health_status) VALUES
         ($1, 'phone-platform-state-connected', 'connected'),
         ($2, 'phone-platform-state-attention', 'attention'),
         ($3, 'phone-platform-state-disconnected', 'disconnected')
       ON CONFLICT (phone_number_id) DO UPDATE
       SET tenant_id = EXCLUDED.tenant_id, health_status = EXCLUDED.health_status,
           disconnected_at = NULL, health_reason_code = NULL`,
      [connectedTenantId, attentionTenantId, disconnectedTenantId],
    );
    await admin.query(
      `UPDATE whatsapp_integrations SET disconnected_at = now()
       WHERE phone_number_id = 'phone-platform-state-disconnected'`,
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_platform_whatsapp_test') THEN
          CREATE ROLE pulso_platform_whatsapp_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_platform_whatsapp_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_platform_whatsapp_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_platform_whatsapp_test`,
    ]);

    const url = new URL(databaseUrl);
    url.username = 'pulso_platform_whatsapp_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  it('exposes the fine-grained whatsappState and keeps whatsappConnected unchanged', async () => {
    const platform = createPlatformStore(rlsPool);
    const tenants = await platform.listPlatformTenants(platformAdminSubject);
    const byId = new Map(tenants.map((tenant) => [tenant.id, tenant]));

    expect(byId.get(connectedTenantId)).toMatchObject({
      whatsappState: 'connected',
      whatsappConnected: true,
    });
    // Atenção continua conectada no booleano antigo, como manda whatsappConnectedSql.
    expect(byId.get(attentionTenantId)).toMatchObject({
      whatsappState: 'attention',
      whatsappConnected: true,
    });
    expect(byId.get(disconnectedTenantId)).toMatchObject({
      whatsappState: 'disconnected',
      whatsappConnected: false,
    });
    // Sem linha em whatsapp_integrations não há estado do helper: a projeção mapeia para `never`.
    expect(byId.get(neverTenantId)).toMatchObject({
      whatsappState: 'never',
      whatsappConnected: false,
    });

    await expect(
      platform.getPlatformTenant(platformAdminSubject, neverTenantId),
    ).resolves.toMatchObject({
      whatsappState: 'never',
      whatsappConnected: false,
    });
  });

  it('keeps the projection out of reach without platform admin authority', async () => {
    const platform = createPlatformStore(rlsPool);
    const tenants = await platform.listPlatformTenants(nonAdminSubject);
    expect(tenants.map((tenant) => tenant.id)).not.toEqual(expect.arrayContaining(allTenantIds));
    await expect(
      platform.getPlatformTenant(nonAdminSubject, connectedTenantId),
    ).resolves.toBeNull();
  });
});
