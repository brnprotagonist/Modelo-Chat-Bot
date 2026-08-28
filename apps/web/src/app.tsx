import { type FormEvent, useEffect, useState } from 'react';

type SessionView = {
  user: { id: string; name: string | null; email: string };
  tenant: { id: string; slug: string; name: string; role: 'OWNER' | 'MEMBER' };
};

type Conversation = {
  id: string;
  contact: { name: string | null; whatsappUserId: string };
  lastMessage: { id: string; type: string; body: string | null; sentAt: string } | null;
};

const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';

async function loadSession(): Promise<SessionView | null> {
  const response = await fetch(`${apiBase}/api/me`, { credentials: 'include' });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Não foi possível carregar sua conta.');
  return response.json() as Promise<SessionView>;
}

async function loadConversations(): Promise<Conversation[]> {
  const response = await fetch(`${apiBase}/api/conversations`, { credentials: 'include' });
  if (!response.ok) throw new Error('Não foi possível carregar as conversas.');
  return response.json() as Promise<Conversation[]>;
}

export function App() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<'hoje' | 'conversas'>('hoje');
  const [conversations, setConversations] = useState<Conversation[]>([]);

  useEffect(() => {
    loadSession()
      .then(setSession)
      .catch(() => setError('Não foi possível conectar ao painel.'))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (!session) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        void loadConversations()
          .then(setConversations)
          .catch(() => undefined);
      }
    };
    refresh();
    const interval = window.setInterval(refresh, 3_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [session]);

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
          <a
            className={page === 'hoje' ? 'active' : undefined}
            href="#hoje"
            onClick={() => setPage('hoje')}
          >
            Hoje
          </a>
          <a
            className={page === 'conversas' ? 'active' : undefined}
            href="#conversas"
            onClick={() => setPage('conversas')}
          >
            Conversas
          </a>
        </nav>
      </aside>
      <main id={page}>
        <header>
          <div>
            <span className="eyebrow">Empresa</span>
            <h1>{page === 'hoje' ? session.tenant.name : 'Conversas'}</h1>
          </div>
          <div className="user">
            <strong>{session.user.name ?? session.user.email}</strong>
            <span>{session.tenant.role === 'OWNER' ? 'Proprietário' : 'Integrante'}</span>
          </div>
        </header>

        {page === 'hoje' ? (
          <section className="welcome-card">
            <h2>Painel conectado</h2>
            <p>Seu acesso está vinculado somente a esta empresa.</p>
          </section>
        ) : (
          <section className="conversation-list" aria-label="Conversas do WhatsApp">
            {conversations.length === 0 ? (
              <p className="empty-state">Nenhuma conversa ainda.</p>
            ) : (
              conversations.map((conversation) => (
                <article className="conversation-card" key={conversation.id}>
                  <div>
                    <strong>
                      {conversation.contact.name ?? conversation.contact.whatsappUserId}
                    </strong>
                    <span>{conversation.contact.whatsappUserId}</span>
                  </div>
                  <p>
                    {conversation.lastMessage?.body ??
                      (conversation.lastMessage ? `Mensagem ${conversation.lastMessage.type}` : '')}
                  </p>
                </article>
              ))
            )}
          </section>
        )}
      </main>
    </div>
  );
}
