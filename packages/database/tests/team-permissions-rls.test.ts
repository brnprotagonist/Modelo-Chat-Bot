import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const roleName = 'pulso_team_permissions_test';
const rolePassword = 'team-permissions-test-only';

describeWithDatabase('team permission management with RLS', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${roleName}') THEN
        CREATE ROLE ${roleName} LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOBYPASSRLS;
      END IF;
    END $$`);
    await admin.query(
      `ALTER ROLE ${roleName} WITH LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOBYPASSRLS`,
    );
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${roleName}`);
    await admin.query(`GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO ${roleName}`);
    await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleName}`);

    const url = new URL(databaseUrl!);
    url.username = roleName;
    url.password = rolePassword;
    database = createDatabase(url.toString());
  });

  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  async function fixture() {
    const marker = randomUUID();
    const tenantId = randomUUID();
    const otherTenantId = randomUUID();
    const owner = `owner-${marker}`;
    const manager = `manager-${marker}`;
    const member = `member-${marker}`;
    const target = `target-${marker}`;
    const otherOwner = `other-owner-${marker}`;
    const otherMember = `other-member-${marker}`;
    const targetEmail = `target-${marker}@example.test`;

    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
       ($1, $7),
       ($2, $8),
       ($3, $9),
       ($4, $10),
       ($5, $11),
       ($6, $12)`,
      [
        owner,
        manager,
        member,
        target,
        otherOwner,
        otherMember,
        `owner-${marker}@example.test`,
        `manager-${marker}@example.test`,
        `member-${marker}@example.test`,
        targetEmail,
        `other-owner-${marker}@example.test`,
        `other-member-${marker}@example.test`,
      ],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, $3, 'Team permissions tenant'),
       ($2, $4, 'Other team permissions tenant')`,
      [tenantId, otherTenantId, `team-${marker}`, `other-team-${marker}`],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, $3, 'OWNER'),
       ($1, $4, 'MEMBER'),
       ($1, $5, 'MEMBER'),
       ($1, $6, 'MEMBER'),
       ($2, $7, 'OWNER'),
       ($2, $8, 'MEMBER')`,
      [tenantId, otherTenantId, owner, manager, member, target, otherOwner, otherMember],
    );
    await admin.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission, is_active)
       VALUES ($1, $2, 'GERENCIAR_EQUIPE', true)`,
      [tenantId, manager],
    );

    return {
      tenantId,
      otherTenantId,
      owner,
      manager,
      member,
      target,
      targetEmail,
      otherMember,
    };
  }

  async function activePermissions(tenantId: string, authSubject: string) {
    const result = await admin.query<{ permission: string }>(
      `SELECT permission
       FROM membership_permissions
       WHERE tenant_id = $1 AND auth_subject = $2 AND is_active
       ORDER BY permission`,
      [tenantId, authSubject],
    );
    return result.rows.map((row) => row.permission);
  }

  it('lets an OWNER grant and immediately revoke a member permission under RLS', async () => {
    const f = await fixture();

    expect(
      await database.setTeamMemberPermissions(f.owner, f.tenantId, f.target, [
        'VISUALIZAR_ORCAMENTOS',
      ]),
    ).toMatchObject({ status: 'updated' });
    expect(await activePermissions(f.tenantId, f.target)).toEqual(['VISUALIZAR_ORCAMENTOS']);

    expect(
      await database.setTeamMemberPermissions(f.owner, f.tenantId, f.target, []),
    ).toMatchObject({
      status: 'updated',
    });
    expect(await activePermissions(f.tenantId, f.target)).toEqual([]);
  });

  it('lets a delegated manager edit another member but refuses self-editing', async () => {
    const f = await fixture();

    expect(
      await database.setTeamMemberPermissions(f.manager, f.tenantId, f.target, [
        'APROVAR_PAGAMENTOS',
      ]),
    ).toMatchObject({ status: 'updated' });
    expect(await activePermissions(f.tenantId, f.target)).toEqual(['APROVAR_PAGAMENTOS']);

    expect(
      await database.setTeamMemberPermissions(f.manager, f.tenantId, f.manager, [
        'GERENCIAR_EQUIPE',
        'VISUALIZAR_ORCAMENTOS',
      ]),
    ).toEqual({ status: 'forbidden' });
    expect(await activePermissions(f.tenantId, f.manager)).toEqual(['GERENCIAR_EQUIPE']);

    expect(
      await database.setTeamMemberPermissions(f.owner, f.tenantId, f.manager, []),
    ).toMatchObject({
      status: 'updated',
    });
    expect(
      await database.setTeamMemberPermissions(f.manager, f.tenantId, f.target, [
        'VISUALIZAR_ORCAMENTOS',
      ]),
    ).toEqual({ status: 'forbidden' });
  });

  it('keeps the OWNER protected from delegated team management under RLS', async () => {
    const f = await fixture();

    expect(await database.setTeamMemberPermissions(f.manager, f.tenantId, f.owner, [])).toEqual({
      status: 'protected_owner',
    });
    expect(await database.revokeTeamMember(f.manager, f.tenantId, f.owner)).toEqual({
      status: 'protected_owner',
    });
  });

  it('refuses permission changes from an ordinary member', async () => {
    const f = await fixture();

    expect(
      await database.setTeamMemberPermissions(f.member, f.tenantId, f.target, [
        'VISUALIZAR_ORCAMENTOS',
      ]),
    ).toEqual({ status: 'forbidden' });
    expect(await activePermissions(f.tenantId, f.target)).toEqual([]);
  });

  it('does not expose or change a member from another tenant', async () => {
    const f = await fixture();

    expect(
      await database.setTeamMemberPermissions(f.owner, f.tenantId, f.otherMember, [
        'VISUALIZAR_ORCAMENTOS',
      ]),
    ).toEqual({ status: 'not_found' });
    expect(await activePermissions(f.otherTenantId, f.otherMember)).toEqual([]);
  });

  it('revokes a member and can reactivate an existing permission row under RLS', async () => {
    const f = await fixture();
    await database.setTeamMemberPermissions(f.owner, f.tenantId, f.target, ['GERENCIAR_EQUIPE']);

    expect(await database.revokeTeamMember(f.owner, f.tenantId, f.target)).toEqual({
      status: 'revoked',
    });
    expect(await activePermissions(f.tenantId, f.target)).toEqual([]);

    expect(await database.addTeamMember(f.owner, f.tenantId, f.targetEmail)).toMatchObject({
      status: 'added',
      member: { authSubject: f.target, permissions: [] },
    });
    expect(
      await database.setTeamMemberPermissions(f.owner, f.tenantId, f.target, ['GERENCIAR_EQUIPE']),
    ).toMatchObject({ status: 'updated', member: { permissions: ['GERENCIAR_EQUIPE'] } });
    expect(await activePermissions(f.tenantId, f.target)).toEqual(['GERENCIAR_EQUIPE']);
  });
});
