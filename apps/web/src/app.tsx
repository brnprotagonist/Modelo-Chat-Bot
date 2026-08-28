import { type FormEvent, useEffect, useState } from 'react';

type SessionView = {
  user: { id: string; name: string | null; email: string };
  tenant: { id: string; slug: string; name: string; role: 'OWNER' | 'MEMBER' };
};

const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';

async function loadSession(): Promise<SessionView | null> {
  const response = await fetch(`${apiBase}/api/me`, { credentials: 'include' });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Não foi possível carregar sua conta.');
  return response.json() as Promise<SessionView>;
}

export function App() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    loadSession()
      .then(setSession)
      .catch(() => setError('Não foi possível conectar ao painel.'))
      .finally(() => setChecking(false));
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const response = await fetch(`${apiBase}/api/auth/sign-in/email`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
    });

    if (!response.ok) {
      setError('E-mail ou senha inválidos.');
      setSubmitting(false);
      return;
    }

    try {
      setSession(await loadSession());
    } catch {
      setError('Login realizado, mas não foi possível carregar sua empresa.');
    } finally {
      setSubmitting(false);
    }
  }

  if (checking) return <main className="center-card">Carregando painel…</main>;

  if (!session) {
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="login-title">
          <div className="brand">pulso</div>
          <h1 id="login-title">Entrar no painel</h1>
          <p>Use o acesso administrativo da sua empresa.</p>
          <form onSubmit={signIn}>
            <label>
              E-mail
              <input name="email" type="email" autoComplete="email" required />
            </label>
            <label>
              Senha
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" disabled={submitting}>
              {submitting ? 'Entrando…' : 'Entrar'}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <div className="shell">
      <aside>
        <div className="brand">pulso</div>
        <nav aria-label="Navegação principal">
          <a className="active" href="#hoje">
            Hoje
          </a>
        </nav>
      </aside>
      <main id="hoje">
        <header>
          <div>
            <span className="eyebrow">Empresa</span>
            <h1>{session.tenant.name}</h1>
          </div>
          <div className="user">
            <strong>{session.user.name ?? session.user.email}</strong>
            <span>{session.tenant.role === 'OWNER' ? 'Proprietário' : 'Integrante'}</span>
          </div>
        </header>
        <section className="welcome-card">
          <h2>Painel conectado</h2>
          <p>Seu acesso está vinculado somente a esta empresa.</p>
        </section>
      </main>
    </div>
  );
}
