import { useState, type FormEvent } from 'react';
import { apiFetch, readApiError } from './api.js';
import {
  AccessCodeStep,
  AccessError,
  AccessIdentity,
  AccessLink,
  AccessPasswordField,
  AccessShell,
  AccessSubmit,
  AccessTextField,
  GoogleAuthButton,
  TurnstileWidget,
  normalizeEmail,
  passwordProblem,
  readAuthError,
  sendVerificationCode,
  turnstileSiteKey,
  useGoogleAuthAvailable,
} from './access-form.js';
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
  return sendVerificationCode(email, 'email-verification');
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
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRequired = turnstileSiteKey !== '';
  const googleAvailable = useGoogleAuthAvailable();

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const accountEmail = normalizeEmail(form.get('email'));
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
          name: String(form.get('name') ?? '').trim(),
          email: accountEmail,
          password,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      if (!response.ok) {
        setError(
          await readAuthError(
            response,
            'Não foi possível criar a conta. Confira os dados e tente de novo.',
          ),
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
        body: JSON.stringify({ name: String(form.get('name') ?? '').trim() }),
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

  return (
    <AccessShell titleId={step === 'verify' ? 'email-code-title' : 'signup-title'}>
      {step === 'account' ? (
        <>
          <h1 id="signup-title">Criar conta</h1>
          <p>Comece grátis: você só paga na hora de conectar o WhatsApp.</p>
          <form className="access-form" onSubmit={createAccount}>
            <GoogleAuthButton
              available={googleAvailable}
              callbackURL={`${window.location.origin}/cadastro`}
              onError={setError}
            />
            <AccessTextField name="name" label="Seu nome" autoComplete="name" autoFocus />
            <AccessTextField name="email" label="E-mail" type="email" autoComplete="email" />
            <AccessPasswordField
              name="password"
              label="Senha"
              autoComplete="new-password"
              showStrength
            />
            <TurnstileWidget
              onToken={setTurnstileToken}
              onError={() =>
                setError('Não foi possível carregar a verificação. Recarregue a página.')
              }
            />
            <AccessError message={error} />
            <AccessSubmit
              busy={submitting}
              label="Criar conta"
              busyLabel="Criando…"
              disabled={turnstileRequired && !turnstileToken}
            />
            <AccessLink onClick={onBackToLogin}>Já tenho conta</AccessLink>
          </form>
        </>
      ) : step === 'verify' ? (
        <AccessCodeStep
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
          <form className="access-form" onSubmit={createCompany}>
            <AccessTextField
              name="name"
              label="Nome da empresa"
              autoComplete="organization"
              autoFocus
            />
            <AccessError message={error} />
            <AccessSubmit busy={submitting} label="Criar empresa" busyLabel="Criando…" />
          </form>
          {email ? (
            <AccessIdentity email={email} onSwitch={() => void switchEmail()} busy={switching} />
          ) : null}
        </>
      )}
    </AccessShell>
  );
}
