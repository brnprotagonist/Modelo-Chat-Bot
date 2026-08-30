import { type FormEvent, useEffect, useState } from 'react';
import { SettingsPage, type ThemePreference } from './settings.js';

type SessionView = {
  user: { id: string; name: string | null; email: string };
  tenant: { id: string; slug: string; name: string; role: 'OWNER' | 'MEMBER' };
};

type ControlState = 'AI_ACTIVE' | 'HUMAN_ACTIVE';

type Conversation = {
  id: string;
  controlState: ControlState;
  humanOwnerAuthSubject: string | null;
  contact: { name: string | null; whatsappUserId: string };
  lastMessage: { id: string; type: string; body: string | null; sentAt: string } | null;
};

type MetricPeriod = 'this-month' | 'previous-month';

type PilotMetrics = {
  period: { from: string; to: string };
  customersServed: number;
  wonCount: number;
  confirmedValueCents: number;
  quotesAwaitingApproval: number;
  quoteToWonRate: { won: number; quotesPresented: number; rate: number | null };
  quoteReadyCount: number;
  medianTimeToQuoteReadySeconds: number | null;
  pendingPayments: { count: number; amountCents: number };
  humanHandoffs: number;
  lostReasons: Array<{ reason: string; count: number }>;
};

type ConversationDetail = {
  id: string;
  controlState: ControlState;
  humanOwnerAuthSubject: string | null;
  contact: { name: string | null; whatsappUserId: string };
  messages: Array<{
    id: string;
    direction: 'INBOUND' | 'OUTBOUND';
    type: string;
    body: string | null;
    sentAt: string;
  }>;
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

function metricPeriodBounds(period: MetricPeriod) {
  const now = new Date();
  const offset = period === 'this-month' ? 0 : -1;
  return {
    from: new Date(now.getFullYear(), now.getMonth() + offset, 1),
    to: new Date(now.getFullYear(), now.getMonth() + offset + 1, 1),
  };
}

async function loadMetrics(period: MetricPeriod): Promise<PilotMetrics> {
  const bounds = metricPeriodBounds(period);
  const query = new URLSearchParams({
    from: bounds.from.toISOString(),
    to: bounds.to.toISOString(),
  });
  const response = await fetch(`${apiBase}/api/metrics?${query}`, { credentials: 'include' });
  if (!response.ok) throw new Error('Não foi possível carregar as métricas.');
  return response.json() as Promise<PilotMetrics>;
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });

function formatDuration(seconds: number | null) {
  if (seconds === null) return '—';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}min` : `${hours}h`;
}

const lostReasonLabels: Record<string, string> = {
  PRICE: 'Preço',
  TIMING_POSTPONED: 'Timing / adiamento',
  COMPETITOR: 'Concorrente',
  TRUST: 'Confiança',
  FINANCIAL_CONSTRAINT: 'Restrição financeira',
  NO_FIT: 'Sem fit',
  NO_RESPONSE: 'Sem resposta',
  OTHER: 'Outro',
};

async function loadConversation(id: string): Promise<ConversationDetail> {
  const response = await fetch(`${apiBase}/api/conversations/${id}`, { credentials: 'include' });
  if (!response.ok) throw new Error('Não foi possível abrir a conversa.');
  return response.json() as Promise<ConversationDetail>;
}

export function App() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<'hoje' | 'conversas' | 'metricas' | 'configuracoes'>('hoje');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [conversationError, setConversationError] = useState('');
  const [metricPeriod, setMetricPeriod] = useState<MetricPeriod>('this-month');
  const [metrics, setMetrics] = useState<PilotMetrics | null>(null);
  const [metricsError, setMetricsError] = useState('');
  const [theme, setTheme] = useState<ThemePreference>(() => {
    const saved = window.localStorage.getItem('pulso-theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    window.localStorage.setItem('pulso-theme', theme);
    apply();
    if (theme === 'system') media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    loadSession()
      .then(setSession)
      .catch(() => setError('Não foi possível conectar ao painel.'))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (!session) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void loadConversations()
        .then(setConversations)
        .catch(() => undefined);
      if (selectedId) {
        void loadConversation(selectedId)
          .then(setDetail)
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
  }, [session, selectedId]);

  useEffect(() => {
    if (!session || page !== 'metricas') return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void loadMetrics(metricPeriod)
        .then((result) => {
          setMetrics(result);
          setMetricsError('');
        })
        .catch(() => setMetricsError('Não foi possível carregar as métricas.'));
    };
    setMetrics(null);
    refresh();
    const interval = window.setInterval(refresh, 3_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [session, page, metricPeriod]);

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

  async function openConversation(id: string) {
    setSelectedId(id);
    setConversationError('');
    try {
      setDetail(await loadConversation(id));
    } catch {
      setConversationError('Não foi possível abrir a conversa.');
    }
  }

  async function controlConversation(action: 'takeover' | 'return-to-ai') {
    if (!detail) return;
    setConversationError('');
    const response = await fetch(`${apiBase}/api/conversations/${detail.id}/${action}`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!response.ok) {
      setConversationError(
        response.status === 409
          ? 'A conversa mudou de estado. Atualize e tente de novo.'
          : 'Você não pode fazer essa ação agora.',
      );
      return;
    }
    setDetail(await loadConversation(detail.id));
    setConversations(await loadConversations());
  }

  async function sendHumanMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const form = new FormData(event.currentTarget);
    const body = String(form.get('body') ?? '').trim();
    if (!body) return;
    setConversationError('');
    const response = await fetch(`${apiBase}/api/conversations/${detail.id}/messages`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body }),
    });
    if (!response.ok) {
      setConversationError(
        'A mensagem não foi enviada. Confira o controle da conversa e tente de novo.',
      );
      return;
    }
    event.currentTarget.reset();
    setDetail(await loadConversation(detail.id));
    setConversations(await loadConversations());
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
          <a
            className={page === 'metricas' ? 'active' : undefined}
            href="#metricas"
            onClick={() => setPage('metricas')}
          >
            Métricas
          </a>
          <a
            className={page === 'configuracoes' ? 'active' : undefined}
            href="#configuracoes"
            onClick={() => setPage('configuracoes')}
          >
            Configurações
          </a>
        </nav>
      </aside>
      <main id={page}>
        <header>
          <div>
            <span className="eyebrow">Empresa</span>
            <h1>
              {page === 'hoje'
                ? session.tenant.name
                : page === 'conversas'
                  ? 'Conversas'
                  : page === 'metricas'
                    ? 'Métricas'
                    : 'Configurações'}
            </h1>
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
        ) : page === 'conversas' ? (
          <div className="conversation-workspace">
            <section className="conversation-list" aria-label="Conversas do WhatsApp">
              {conversations.length === 0 ? (
                <p className="empty-state">Nenhuma conversa ainda.</p>
              ) : (
                conversations.map((conversation) => (
                  <button
                    className={`conversation-card ${selectedId === conversation.id ? 'selected' : ''}`}
                    key={conversation.id}
                    type="button"
                    onClick={() => void openConversation(conversation.id)}
                  >
                    <div>
                      <strong>
                        {conversation.contact.name ?? conversation.contact.whatsappUserId}
                      </strong>
                      <span>{conversation.controlState === 'HUMAN_ACTIVE' ? 'Humano' : 'IA'}</span>
                    </div>
                    <p>
                      {conversation.lastMessage?.body ??
                        (conversation.lastMessage
                          ? `Mensagem ${conversation.lastMessage.type}`
                          : '')}
                    </p>
                  </button>
                ))
              )}
            </section>

            <section className="conversation-detail" aria-label="Conversa aberta">
              {!detail ? (
                <p className="empty-state">Selecione uma conversa.</p>
              ) : (
                <>
                  <div className="conversation-detail-header">
                    <div>
                      <h2>{detail.contact.name ?? detail.contact.whatsappUserId}</h2>
                      <span>{detail.contact.whatsappUserId}</span>
                    </div>
                    <span className="control-badge">
                      {detail.controlState === 'HUMAN_ACTIVE' ? 'Atendimento humano' : 'IA ativa'}
                    </span>
                  </div>

                  <div className="message-history" aria-label="Histórico da conversa">
                    {detail.messages.map((message) => (
                      <div
                        className={`message ${message.direction === 'OUTBOUND' ? 'outbound' : 'inbound'}`}
                        key={message.id}
                      >
                        {message.body ?? `Mensagem ${message.type}`}
                      </div>
                    ))}
                  </div>

                  {conversationError ? (
                    <p className="error" role="alert">
                      {conversationError}
                    </p>
                  ) : null}

                  {detail.controlState === 'AI_ACTIVE' ? (
                    <button type="button" onClick={() => void controlConversation('takeover')}>
                      Assumir conversa
                    </button>
                  ) : detail.humanOwnerAuthSubject === session.user.id ? (
                    <div className="human-controls">
                      <form onSubmit={sendHumanMessage}>
                        <label>
                          Responder como humano
                          <textarea name="body" rows={3} maxLength={4096} required />
                        </label>
                        <button type="submit">Enviar mensagem</button>
                      </form>
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => void controlConversation('return-to-ai')}
                      >
                        Devolver para IA
                      </button>
                    </div>
                  ) : (
                    <p className="empty-state">Esta conversa está com outro atendente.</p>
                  )}
                </>
              )}
            </section>
          </div>
        ) : page === 'metricas' ? (
          <section className="metrics-page" aria-label="Métricas do piloto">
            <div className="metrics-toolbar">
              <div>
                <h2>Resultado real do período</h2>
                <p>Somente eventos registrados pelo Pulso entram nesses números.</p>
              </div>
              <label>
                Período
                <select
                  aria-label="Período das métricas"
                  value={metricPeriod}
                  onChange={(event) => setMetricPeriod(event.target.value as MetricPeriod)}
                >
                  <option value="this-month">Este mês</option>
                  <option value="previous-month">Mês anterior</option>
                </select>
              </label>
            </div>

            {metricsError ? (
              <p className="error" role="alert">
                {metricsError}
              </p>
            ) : null}
            {!metrics ? (
              <p className="empty-state">Carregando métricas…</p>
            ) : (
              <>
                <div className="metric-main-grid">
                  <article className="metric-card">
                    <span>Clientes atendidos no mês</span>
                    <strong>{metrics.customersServed}</strong>
                  </article>
                  <article className="metric-card">
                    <span>Fecharam com a gente</span>
                    <strong>{metrics.wonCount}</strong>
                  </article>
                  <article className="metric-card">
                    <span>Valor confirmado</span>
                    <strong>{money.format(metrics.confirmedValueCents / 100)}</strong>
                  </article>
                  <article className="metric-card">
                    <span>Orçamentos aguardando aprovação</span>
                    <strong>{metrics.quotesAwaitingApproval}</strong>
                  </article>
                </div>

                <p className="baseline-note">
                  Sem comparação histórica: o primeiro período real do piloto forma o baseline.
                </p>

                <div className="metric-secondary-grid">
                  <article className="metric-card">
                    <span>Taxa orçamento → venda</span>
                    <strong>
                      {metrics.quoteToWonRate.rate === null
                        ? '—'
                        : percent.format(metrics.quoteToWonRate.rate)}
                    </strong>
                    <small>
                      {metrics.quoteToWonRate.won} WON / {metrics.quoteToWonRate.quotesPresented}{' '}
                      apresentados
                    </small>
                  </article>
                  <article className="metric-card">
                    <span>Quote Ready no período</span>
                    <strong>{metrics.quoteReadyCount}</strong>
                    <small>necessidades prontas para orçamento</small>
                  </article>
                  <article className="metric-card">
                    <span>Tempo mediano até Quote Ready</span>
                    <strong>{formatDuration(metrics.medianTimeToQuoteReadySeconds)}</strong>
                  </article>
                  <article className="metric-card">
                    <span>Pagamentos pendentes</span>
                    <strong>{metrics.pendingPayments.count}</strong>
                    <small>
                      {money.format(metrics.pendingPayments.amountCents / 100)} aguardando
                      verificação
                    </small>
                  </article>
                  <article className="metric-card">
                    <span>Handoffs humanos</span>
                    <strong>{metrics.humanHandoffs}</strong>
                  </article>
                </div>

                <section className="loss-card" aria-labelledby="loss-title">
                  <div>
                    <span className="eyebrow">Perdas reais</span>
                    <h2 id="loss-title">Principais motivos de perda</h2>
                  </div>
                  {metrics.lostReasons.length === 0 ? (
                    <p className="empty-state">Nenhuma oportunidade perdida neste período.</p>
                  ) : (
                    <ul>
                      {metrics.lostReasons.map((item) => (
                        <li key={item.reason}>
                          <span>{lostReasonLabels[item.reason] ?? item.reason}</span>
                          <strong>{item.count}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}
          </section>
        ) : (
          <SettingsPage theme={theme} setTheme={setTheme} />
        )}
      </main>
    </div>
  );
}
