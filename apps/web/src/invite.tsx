import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { EmailCodeStep, startSignupCode } from './signup.js';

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
    if (!invitation) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    if (password !== String(form.get('confirmation') ?? '')) {
      setError('As senhas precisam ser iguais.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const response = await apiFetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: invitation.email,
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
    if (!invitation) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    setSubmitting(true);
    setError('');
    try {
      const response = await apiFetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: invitation.email, password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        if (response.status === 403 && body?.code === 'EMAIL_NOT_VERIFIED') {
          if (!(await startSignupCode(invitation.email))) {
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

  return (
    <main className="invite-page">
      <section className="invite-card" aria-labelledby="invite-title">
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        {loading ? (
          <p role="status">Carregando convite…</p>
        ) : !invitation ? (
          <>
            <h1 id="invite-title">Convite indisponível</h1>
            <p className="error" role="alert">
              {error || 'Este convite não pode mais ser usado.'}
            </p>
          </>
        ) : (
          <>
            <span className="eyebrow">Convite de acesso</span>
            {step === 'verify' ? (
              <EmailCodeStep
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
                {error ? (
                  <p className="error invite-feedback" role="alert">
                    {error}
                  </p>
                ) : null}
                {existingAccount ? (
                  <form className="invite-form" onSubmit={signInAndAccept}>
                    <label>
                      E-mail
                      <input type="email" value={invitation.email} readOnly />
                    </label>
                    <label>
                      Senha
                      <input
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                      />
                    </label>
                    <button type="submit" disabled={submitting}>
                      {submitting ? 'Entrando…' : 'Entrar e aceitar convite'}
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => setExistingAccount(false)}
                    >
                      Criar uma conta nova
                    </button>
                  </form>
                ) : (
                  <form className="invite-form" onSubmit={createAccess}>
                    <label>
                      E-mail
                      <input type="email" value={invitation.email} readOnly />
                    </label>
                    <label>
                      Nome
                      <input
                        name="name"
                        defaultValue={invitation.inviteeName ?? ''}
                        autoComplete="name"
                        required
                      />
                    </label>
                    <label>
                      Criar senha
                      <input
                        name="password"
                        type="password"
                        autoComplete="new-password"
                        minLength={8}
                        required
                      />
                    </label>
                    <label>
                      Confirmar senha
                      <input
                        name="confirmation"
                        type="password"
                        autoComplete="new-password"
                        minLength={8}
                        required
                      />
                    </label>
                    <button type="submit" disabled={submitting}>
                      {submitting ? 'Criando…' : 'Criar acesso'}
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => setExistingAccount(true)}
                    >
                      Já tenho acesso
                    </button>
                  </form>
                )}
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}
