import { useState, type FormEvent } from 'react';
import { apiFetch, readApiError } from './api.js';

export type SignupStep = 'account' | 'company';

export async function accountNeedsCompany(): Promise<boolean> {
  const response = await apiFetch('/api/me');
  return response.status === 403 && (await readApiError(response)) === 'no_membership';
}

export function SignupPage({
  initialStep,
  onCompanyCreated,
  onBackToLogin,
}: {
  initialStep: SignupStep;
  onCompanyCreated: () => Promise<void>;
  onBackToLogin: () => void;
}) {
  const [step, setStep] = useState<SignupStep | 'confirm_email'>(initialStep);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await apiFetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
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
      setStep((await accountNeedsCompany()) ? 'company' : 'confirm_email');
    } catch {
      setError('Não foi possível conectar. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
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
            ? 'Confirme seu e-mail pelo link que enviamos e tente de novo.'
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
        ) : step === 'company' ? (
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
          </>
        ) : (
          <>
            <h1 id="signup-title">Confirme seu e-mail</h1>
            <p role="status">
              Enviamos um link de confirmação para o seu e-mail. Confirme e depois entre para criar
              a empresa.
            </p>
            <button className="auth-link" type="button" onClick={onBackToLogin}>
              Ir para o login
            </button>
          </>
        )}
      </section>
    </main>
  );
}
