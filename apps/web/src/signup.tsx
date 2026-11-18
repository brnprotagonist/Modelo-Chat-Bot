import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch, readApiError } from './api.js';
import { signOutOfPanel } from './profile-menu.js';

export type SignupStep = 'account' | 'verify' | 'company';

export type SignupSession = { step: SignupStep; email: string };

const RESEND_COOLDOWN_SECONDS = 60;

/** Lê a etapa real do cadastro: sem empresa, o servidor diz se o e-mail já foi confirmado. */
export async function signupResume(): Promise<SignupSession | null> {
  const response = await apiFetch('/api/auth/get-session?disableCookieCache=true');
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as {
    user?: { email?: unknown; emailVerified?: unknown };
  } | null;
  const email = body?.user?.email;
  if (typeof email !== 'string' || !email) return null;
  return { step: body.user?.emailVerified === true ? 'company' : 'verify', email };
}

export async function startSignupCode(email: string): Promise<boolean> {
  const response = await apiFetch('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, type: 'email-verification' }),
  });
  return response.ok;
}

/**
 * Tela do código de 6 dígitos, compartilhada pelo cadastro (#369), pelo login de
 * conta não confirmada e pelo convite (#370). O pai decide o que fazer depois do
 * código certo — criar empresa, entrar no painel ou aceitar o convite.
 */
export function EmailCodeStep({
  email,
  initialResendSeconds = 0,
  onVerified,
  onSwitchEmail,
  switchEmailLabel = 'Usar outro e-mail',
}: {
  email: string;
  initialResendSeconds?: number;
  onVerified: () => Promise<void> | void;
  onSwitchEmail: () => Promise<void> | void;
  switchEmailLabel?: string;
}) {
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(initialResendSeconds);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  async function verifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verifying) return;
    setVerifying(true);
    setError('');
    try {
      if (!confirmed) {
        const form = new FormData(event.currentTarget);
        const code = String(form.get('code') ?? '').replace(/\D/g, '');
        if (code.length !== 6) {
          setError('Digite os 6 dígitos do código.');
          return;
        }
        const response = await apiFetch('/api/auth/email-otp/verify-email', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, otp: code }),
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
          setError(
            body?.code === 'TOO_MANY_ATTEMPTS'
              ? 'Muitas tentativas. Reenvie o código.'
              : 'Código incorreto ou expirado',
          );
          return;
        }
        // A sessão em cache pode manter `emailVerified: false`; esta leitura ignora o cache.
        await apiFetch('/api/auth/get-session?disableCookieCache=true');
        setConfirmed(true);
      }
      await onVerified();
      setNotice('');
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Não foi possível confirmar o código. Tente novamente.',
      );
    } finally {
      setVerifying(false);
    }
  }

  async function resendCode() {
    if (!email || resendSeconds > 0 || resending) return;
    setResending(true);
    setError('');
    try {
      if (await startSignupCode(email)) {
        setConfirmed(false);
        setNotice(`Enviamos um novo código para ${email}.`);
        setResendSeconds(RESEND_COOLDOWN_SECONDS);
      } else {
        setError('Não foi possível enviar o código. Tente novamente.');
      }
    } catch {
      setError('Não foi possível enviar o código. Tente novamente.');
    } finally {
      setResending(false);
    }
  }

  async function switchEmail() {
    setSwitching(true);
    setError('');
    try {
      await onSwitchEmail();
    } catch {
      setError('Não foi possível sair. Tente novamente.');
    } finally {
      setSwitching(false);
    }
  }

  return (
    <>
      <h1 id="email-code-title">Confirme seu e-mail</h1>
      <p role="status">Enviamos um código para {email}.</p>
      <form onSubmit={verifyEmail}>
        <label>
          Código
          <input
            className="signup-code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
        </label>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
        <button type="submit" disabled={verifying}>
          {verifying ? 'Confirmando…' : 'Confirmar'}
        </button>
        <button
          className="auth-link"
          type="button"
          disabled={resendSeconds > 0 || resending}
          onClick={() => void resendCode()}
        >
          {resending
            ? 'Enviando…'
            : resendSeconds > 0
              ? `Reenviar código em ${resendSeconds} s`
              : 'Reenviar código'}
        </button>
      </form>
      <p>Não chegou? Veja o spam ou corrija o e-mail.</p>
      <p className="signup-identity">
        Entrando como {email} ·{' '}
        <button className="auth-link" type="button" disabled={switching} onClick={switchEmail}>
          {switchEmailLabel}
        </button>
      </p>
    </>
  );
}

export function SignupPage({
  initialStep,
  initialEmail,
  onCompanyCreated,
  onBackToLogin,
}: {
  initialStep: SignupStep;
  initialEmail: string;
  onCompanyCreated: () => Promise<void>;
  onBackToLogin: () => void;
}) {
  const [step, setStep] = useState<SignupStep>(initialStep);
  const [email, setEmail] = useState(initialEmail);
  const [submitting, setSubmitting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [error, setError] = useState('');

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const accountEmail = String(form.get('email') ?? '')
      .trim()
      .toLowerCase();
    try {
      const response = await apiFetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          email: accountEmail,
          password: form.get('password'),
        }),
      });
      if (!response.ok) {
        setError(
          response.status === 409 || response.status === 422
            ? 'Já existe uma conta com este e-mail. Entre para continuar.'
            : 'Não foi possível criar a conta. Confira os dados e tente de novo.',
        );
        return;
      }
      const session = await signupResume();
      if (session?.step === 'company') {
        setEmail(session.email);
        setStep('company');
        return;
      }
      setEmail(session?.email ?? accountEmail);
      setResendSeconds(RESEND_COOLDOWN_SECONDS);
      setStep('verify');
    } catch {
      setError('Não foi possível conectar. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function switchEmail() {
    setSwitching(true);
    setError('');
    try {
      await signOutOfPanel();
    } catch {
      setError('Não foi possível sair. Tente novamente.');
      setSwitching(false);
      return;
    }
    if (window.location.pathname === '/cadastro') window.history.replaceState(null, '', '/');
    setEmail('');
    setResendSeconds(0);
    setStep('account');
    setSwitching(false);
  }

  async function createCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await apiFetch('/api/companies', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: form.get('name') }),
      });
      if (!response.ok) {
        const code = await readApiError(response);
        setError(
          code === 'email_not_verified'
            ? 'Confirme seu e-mail antes de criar a empresa.'
            : code === 'invalid_company'
              ? 'Informe o nome da empresa.'
              : 'Não foi possível criar a empresa. Tente de novo.',
        );
        return;
      }
      await onCompanyCreated();
    } catch {
      setError('Não foi possível criar a empresa. Tente de novo.');
    } finally {
      setSubmitting(false);
    }
  }

  const identity = email ? (
    <p className="signup-identity">
      Entrando como {email} ·{' '}
      <button className="auth-link" type="button" disabled={switching} onClick={switchEmail}>
        Usar outro e-mail
      </button>
    </p>
  ) : null;

  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="signup-title">
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        {step === 'account' ? (
          <>
            <h1 id="signup-title">Criar conta</h1>
            <p>Comece grátis: você só paga na hora de conectar o WhatsApp.</p>
            <form onSubmit={createAccount}>
              <label>
                Seu nome
                <input name="name" type="text" autoComplete="name" minLength={2} required />
              </label>
              <label>
                E-mail
                <input name="email" type="email" autoComplete="email" required />
              </label>
              <label>
                Senha
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="submit" disabled={submitting}>
                {submitting ? 'Criando…' : 'Criar conta'}
              </button>
              <button className="auth-link" type="button" onClick={onBackToLogin}>
                Já tenho conta
              </button>
            </form>
          </>
        ) : step === 'verify' ? (
          <EmailCodeStep
            email={email}
            initialResendSeconds={resendSeconds}
            onSwitchEmail={switchEmail}
            onVerified={() => {
              setError('');
              setStep('company');
            }}
          />
        ) : (
          <>
            <h1 id="signup-title">Criar empresa</h1>
            <p>Só precisamos do nome. O resto você configura depois.</p>
            <form onSubmit={createCompany}>
              <label>
                Nome da empresa
                <input name="name" type="text" autoComplete="organization" minLength={2} required />
              </label>
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="submit" disabled={submitting}>
                {submitting ? 'Criando…' : 'Criar empresa'}
              </button>
            </form>
            {identity}
          </>
        )}
      </section>
    </main>
  );
}
