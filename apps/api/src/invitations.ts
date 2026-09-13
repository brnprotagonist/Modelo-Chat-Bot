import { createHash, randomBytes } from 'node:crypto';
import type { createDatabase } from '@pulso/database';
import type { InvitationManager, InvitationRole } from '@pulso/database';

export type InvitationEmailMessage = {
  to: string;
  url: string;
  tenantName: string;
  role: InvitationRole;
  expiresAt: Date;
  text: string;
};

export type InvitationEmailAdapter = {
  sendInvitation(input: InvitationEmailMessage): Promise<void>;
};

export type InvitationDelivery = { mode: 'email' } | { mode: 'manual'; url: string };

type Database = ReturnType<typeof createDatabase>;

export function createInvitationToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, sha256: createHash('sha256').update(token).digest('hex') };
}

export function hashInvitationToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function invitationUrl(webOrigin: string, token: string) {
  const url = new URL(webOrigin);
  url.hash = `invite=${token}`;
  return url.toString();
}

function invitationText(input: {
  tenantName: string;
  role: InvitationRole;
  expiresAt: Date;
  url: string;
}) {
  const role = input.role === 'OWNER' ? 'proprietário' : 'integrante';
  return `Você foi convidado como ${role} para acessar ${input.tenantName} na Pulso. O convite expira em ${input.expiresAt.toLocaleDateString('pt-BR')}. Acesse: ${input.url}`;
}

export function createInvitationService(input: {
  database: Database;
  webOrigin: string;
  emailAdapter?: InvitationEmailAdapter;
}) {
  async function deliver(
    manager: InvitationManager,
    invitation: { id: string; email: string; role: InvitationRole; expiresAt: Date },
    tenantName: string,
    token: string,
  ): Promise<InvitationDelivery> {
    const url = invitationUrl(input.webOrigin, token);
    if (!input.emailAdapter) return { mode: 'manual', url };
    try {
      await input.emailAdapter.sendInvitation({
        to: invitation.email,
        url,
        tenantName,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
        text: invitationText({
          tenantName,
          role: invitation.role,
          expiresAt: invitation.expiresAt,
          url,
        }),
      });
      await input.database.markInvitationDelivery(manager, invitation.id, 'SENT');
      return { mode: 'email' };
    } catch (error) {
      await input.database.markInvitationDelivery(manager, invitation.id, 'FAILED');
      throw error;
    }
  }

  return {
    async createPlatformTenant(args: {
      authSubject: string;
      name: string;
      ownerName: string;
      ownerEmail: string;
    }) {
      const { token, sha256 } = createInvitationToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const created = await input.database.createPlatformTenantWithOwnerInvitation(
        args.authSubject,
        {
          name: args.name,
          ownerName: args.ownerName,
          ownerEmail: args.ownerEmail,
          tokenSha256: sha256,
          expiresAt,
        },
      );
      if (!created) throw new Error('platform_admin_required');
      const manager: InvitationManager = {
        authSubject: args.authSubject,
        tenantId: created.tenant.id,
        scope: 'PLATFORM',
      };
      const delivery = await deliver(manager, created.ownerInvite, created.tenant.name, token);
      return { ...created, delivery };
    },

    async createInvitation(args: {
      manager: InvitationManager;
      tenantName: string;
      email: string;
      inviteeName: string | null;
      role: InvitationRole;
      permissions: string[];
    }) {
      const { token, sha256 } = createInvitationToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const invitation = await input.database.createInvitation(args.manager, {
        email: args.email,
        inviteeName: args.inviteeName,
        role: args.role,
        permissions: [...new Set(args.permissions)].sort(),
        tokenSha256: sha256,
        expiresAt,
      });
      if (!invitation) throw new Error('invitation_forbidden');
      const delivery = await deliver(args.manager, invitation, args.tenantName, token);
      return { ...invitation, delivery };
    },

    async resendInvitation(args: {
      manager: InvitationManager;
      invitationId: string;
      tenantName: string;
    }) {
      const existing = await input.database.getManagedInvitation(args.manager, args.invitationId);
      if (!existing || existing.status !== 'PENDING') throw new Error('invitation_not_pending');
      const { token, sha256 } = createInvitationToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const invitation = await input.database.replaceInvitationToken(
        args.manager,
        args.invitationId,
        sha256,
        expiresAt,
      );
      if (!invitation) throw new Error('invitation_not_pending');
      const delivery = await deliver(args.manager, invitation, args.tenantName, token);
      return { ...invitation, delivery };
    },

    async revokeInvitation(args: { manager: InvitationManager; invitationId: string }) {
      if (!(await input.database.revokeInvitation(args.manager, args.invitationId))) {
        throw new Error('invitation_not_pending');
      }
    },

    async inspect(token: string) {
      if (!token) return { status: 'invalid' as const };
      const invitation = await input.database.inspectInvitation(hashInvitationToken(token));
      if (!invitation) return { status: 'invalid' as const };
      if (invitation.status === 'REVOKED') return { status: 'revoked' as const };
      if (invitation.status === 'ACCEPTED') return { status: 'already_accepted' as const };
      if (invitation.expiresAt <= new Date()) return { status: 'expired' as const };
      return invitation;
    },

    async accept(token: string, identity: { authSubject: string; email: string }) {
      if (!token) return { status: 'invalid' as const };
      return input.database.acceptInvitation(hashInvitationToken(token), identity);
    },
  };
}
