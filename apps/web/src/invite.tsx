import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import {
  AccessCodeStep,
  AccessError,
  AccessLink,
  AccessPasswordField,
  AccessShell,
  AccessSubmit,
  AccessTextField,
  normalizeEmail,
  passwordProblem,
  sendVerificationCode,
} from './access-form.js';

type InvitationView = {
  email: string;
  inviteeName: string | null;
  tenantName: string;
  role: 'OWNER' | 'MEMBER';
  expiresAt: string;
};

const invitationErrors: Record<string, string> = {
  invitation_invalid: 'Este convite não é válido.',
  invitation_expired: 'Este convite expirou. Peça um novo convite.',
  invitation_revoked: 'Este convite foi revogado. Peça um novo convite.',
  invitation_already_accepted: 'Este convite já foi usado.',
  invitation_email_mismatch: 'A conta conectada usa outro e-mail.',
  invitation_membership_conflict: 'Esta conta já está vinculada a outra empresa.',
};

async function readError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return (body?.error && invitationErrors[body.error]) || fallback;
}

export function InvitePage({
  token,
  onAccepted,
}: {
  token: string;
  onAccepted: () => Promise<void>;
}) {
  const [invitation, setInvitation] = useState<InvitationView | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [existingAccount, setExistingAccount] = useState(false);
  const [step, setStep] = useState<'access' | 'verify'>('access');
  // A senha do cadastro/sign-in só fica em memória até o código certo.
  const [pendingPassword, setPendingPassword] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void apiFetch('/api/invitations/inspect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(await readError(response, 'Não foi possível abrir o convite.'));
        if (active) setInvitation((await response.json()) as InvitationView);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : 'Não foi possível abrir o convite.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!invitation) return;
    let active = true;
    void apiFetch('/api/auth/get-session?disableCookieCache=true')
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json().catch(() => null)) as {
          user?: { email?: unknown; emailVerified?: unknown };
        } | null;
        if (!active) return;
        const sessionEmail = body?.user?.email;
        if (
          typeof sessionEmail !== 'string' ||
          sessionEmail.toLowerCase() !== invitation.email.toLowerCase()
        )
          return;
        if (body?.user?.emailVerified === true) {
          await acceptInvitation();
        } else {
          setStep('verify');
        }
      })
      .catch(() => {
        // Sem sessão: o convite segue no formulário de acesso.
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- acceptInvitation é recriada a cada render e o efeito deve rodar só quando o convite carrega; incluí-la repetiria a checagem de sessão a cada render
  }, [invitation]);

  async function acceptInvitation(): Promise<boolean> {
    const response = await apiFetch('/api/invitations/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    if (response.status === 401) {
      setExistingAccount(true);
      setStep('access');
      setError('Entre com sua senha para aceitar o convite.');
      return false;
    }
    if (!response.ok) {
      setError(await readError(response, 'Não foi possível aceitar o convite.'));
      return false;
    }
    await onAccepted();
    return true;
  }

  async function createAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invitation || submitting) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const response = await apiFetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: normalizeEmail(invitation.email),
          name: String(form.get('name') ?? '').trim(),
          password,
        }),
      });
      if (!response.ok) {
        if (response.status === 409) setExistingAccount(true);
        throw new Error(
          response.status === 409
            ? 'Esse e-mail já tem acesso. Entre com a senha da conta existente.'
            : 'Não foi possível criar o acesso.',
        );
      }
      setPendingPassword(password);
      setStep('verify');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível criar o acesso.');
    } finally {
      setSubmitting(false);
    }
  }

  async function signInAndAccept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invitation || submitting) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    setSubmitting(true);
    setError('');
    try {
      const response = await apiFetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: normalizeEmail(invitation.email), password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        if (response.status === 403 && body?.code === 'EMAIL_NOT_VERIFIED') {
          if (!(await sendVerificationCode(invitation.email, 'email-verification'))) {
            throw new Error('Não foi possível enviar o código. Tente novamente.');
          }
          setPendingPassword(password);
          setStep('verify');
          return;
        }
        throw new Error('E-mail ou senha inválidos.');
      }
      await acceptInvitation();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível entrar.');
    } finally {
      setSubmitting(false);
    }
  }

  /** Depois do código certo, entra com a senha em memória e aceita o convite. */
  async function confirmInvitationCode() {
    if (!invitation) return;
    if (pendingPassword) {
      const response = await apiFetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: invitation.email, password: pendingPassword }),
      });
      if (!response.ok) {
        throw new Error('E-mail confirmado, mas não foi possível entrar. Tente novamente.');
      }
    }
    setPendingPassword('');
    setError('');
    await acceptInvitation();
  }

  async function switchInvitee() {
    await apiFetch('/api/auth/sign-out', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => undefined);
    setPendingPassword('');
    setStep('access');
    setError('');
  }

  if (loading) {
    return (
      <AccessShell titleId="invite-title">
        <h1 id="invite-title">Convite de acesso</h1>
        <p role="status">Carregando convite…</p>
      </AccessShell>
    );
  }

  if (!invitation) {
    return (
      <AccessShell titleId="invite-title">
        <h1 id="invite-title">Convite indisponível</h1>
        <AccessError message={error || 'Este convite não pode mais ser usado.'} />
      </AccessShell>
    );
  }

  return (
    <AccessShell
      titleId={step === 'verify' ? 'email-code-title' : 'invite-title'}
      eyebrow="Convite de acesso"
    >
      {step === 'verify' ? (
        <AccessCodeStep
          email={invitation.email}
          onVerified={confirmInvitationCode}
          onSwitchEmail={switchInvitee}
        />
      ) : (
        <>
          <h1 id="invite-title">Você foi convidado para acessar {invitation.tenantName}</h1>
          <p>
            Entre como {invitation.role === 'OWNER' ? 'proprietário' : 'integrante'} usando{' '}
            <strong>{invitation.email}</strong>. O convite vence em{' '}
            {new Date(invitation.expiresAt).toLocaleDateString('pt-BR')}.
          </p>
          {existingAccount ? (
            <form className="access-form" onSubmit={signInAndAccept}>
              <AccessTextField
                name="email"
                label="E-mail"
                type="email"
                autoComplete="email"
                value={invitation.email}
                readOnly
              />
              <AccessPasswordField
                name="password"
                label="Senha"
                autoComplete="current-password"
                autoFocus
              />
              <AccessError message={error} />
              <AccessSubmit
                busy={submitting}
                label="Entrar e aceitar convite"
                busyLabel="Entrando…"
              />
              <AccessLink onClick={() => setExistingAccount(false)}>
                Criar uma conta nova
              </AccessLink>
            </form>
          ) : (
            <form className="access-form" onSubmit={createAccess}>
              <AccessTextField
                name="email"
                label="E-mail"
                type="email"
                autoComplete="email"
                value={invitation.email}
                readOnly
              />
              <AccessTextField
                name="name"
                label="Nome"
                autoComplete="name"
                defaultValue={invitation.inviteeName ?? ''}
                autoFocus
              />
              <AccessPasswordField
                name="password"
                label="Criar senha"
                autoComplete="new-password"
                showStrength
              />
              <AccessError message={error} />
              <AccessSubmit busy={submitting} label="Criar acesso" busyLabel="Criando…" />
              <AccessLink onClick={() => setExistingAccount(true)}>Já tenho acesso</AccessLink>
            </form>
          )}
        </>
      )}
    </AccessShell>
  );
}
