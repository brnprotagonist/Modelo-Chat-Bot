import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, Field, Popup } from '../ui/index.js';
import {
  DEMO_COMPANY,
  DEMO_CONTACT,
  DEMO_OTHER_CONTACT,
  DEMO_QUOTE,
  DEMO_STAGE_COLUMNS,
  DEMO_STAGE_TONE,
  DEMO_STEPS,
  demoThread,
  type DemoStage,
} from './fixtures.js';
import '../shell/shell.css';
import '../today.css';
import '../crm.css';
import '../conversations.css';
import '../human-attention-notice.css';
import './demo.css';

/**
 * Demonstração de 60 segundos (#/demo).
 *
 * Roda inteira no navegador: as telas são feitas com os componentes visuais e
 * as classes do painel, mas todos os dados vêm de `fixtures.ts`. Nenhuma
 * requisição sai daqui — nem de leitura do tenant, nem de escrita.
 */

const LAST_STEP = DEMO_STEPS.length - 1;

function formatClock(milliseconds: number) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/* ---------- ícones (mesmos traços do menu do painel) ---------- */

type DemoPage = 'hoje' | 'conversas' | 'crm' | 'assistente' | 'perfil';

const NAV_ICONS: Record<DemoPage, ReactNode> = {
  hoje: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20h14V9.5" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  conversas: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />,
  crm: (
    <>
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="10" y="4" width="5" height="10" rx="1.5" />
      <rect x="17" y="4" width="4" height="13" rx="1.5" />
    </>
  ),
  assistente: (
    <>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z" />
      <path d="M19 15l.7 1.8L21.5 18l-1.8.7L19 20.5l-.7-1.8-1.8-.7 1.8-.7Z" />
    </>
  ),
  perfil: (
    <>
      <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M16 9h2a2 2 0 0 1 2 2v10" />
      <path d="M8 7h4M8 11h4M8 15h4M2 21h20" />
    </>
  ),
};

function DemoIcon({ page, size = 19 }: { page: DemoPage; size?: number }) {
  return (
    <svg
      className="app-nav-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {NAV_ICONS[page]}
    </svg>
  );
}

const NAV_ITEMS: ReadonlyArray<{ page: DemoPage; label: string; short?: string }> = [
  { page: 'hoje', label: 'Hoje' },
  { page: 'conversas', label: 'Atendimento' },
  { page: 'crm', label: 'CRM' },
  { page: 'assistente', label: 'Meu Assistente', short: 'Assistente' },
  { page: 'perfil', label: 'Perfil da empresa' },
];

/* ---------- casca ---------- */

function DemoSidebar({ page, pendencyCount }: { page: 'hoje' | 'crm'; pendencyCount: number }) {
  return (
    <aside className="app-sidebar" aria-label="Menu do painel">
      <div className="app-sidebar-top">
        <span className="app-sidebar-brand">
          <img
            className="brand-logo brand-logo-sidebar"
            src="/pulso-wordmark-light.svg"
            alt="Pulso"
          />
        </span>
      </div>
      <div className="app-sidebar-company">
        <span className="app-sidebar-company-avatar" aria-hidden="true">
          AT
        </span>
        <span className="app-sidebar-company-name">
          <strong>{DEMO_COMPANY.name}</strong>
        </span>
      </div>
      <nav className="app-nav" aria-label="Navegação principal">
        {NAV_ITEMS.map((item) => (
          <div className="app-nav-entry" key={item.page}>
            <span
              className={
                item.page === page || (page === 'crm' && item.page === 'crm')
                  ? 'app-nav-item active'
                  : 'app-nav-item'
              }
              aria-current={item.page === page ? 'page' : undefined}
            >
              <DemoIcon page={item.page} />
              <span className="app-nav-label">{item.label}</span>
              {item.page === 'conversas' && pendencyCount > 0 ? (
                <span className="app-nav-badge" aria-hidden="true" data-badge={pendencyCount} />
              ) : null}
            </span>
            {item.page === 'conversas' ? (
              <div className="app-nav-sub">
                <span className="app-nav-item">Conversas</span>
                <span className="app-nav-item">
                  Pendências
                  {pendencyCount > 0 ? (
                    <span
                      className="count-badge"
                      data-tone="soft"
                      aria-hidden="true"
                      data-badge={pendencyCount}
                    />
                  ) : null}
                </span>
              </div>
            ) : null}
          </div>
        ))}
      </nav>
      <div className="demo-sidebar-note">Demonstração · dados de exemplo</div>
    </aside>
  );
}

function DemoHeader({
  pendencyCount,
  onOpenWaiting,
}: {
  pendencyCount: number;
  onOpenWaiting: () => void;
}) {
  return (
    <header className="app-header">
      <div className="company-heading">
        <img className="brand-mark company-mark" src="/pulso-mark.svg" alt="" aria-hidden="true" />
        <h1 title={DEMO_COMPANY.name}>{DEMO_COMPANY.name}</h1>
        <span className="demo-chip" data-testid="demo-label">
          Demonstração
        </span>
      </div>
      <div className="header-actions">
        {pendencyCount > 0 ? (
          <button
            className="waiting-pill"
            type="button"
            data-demo-tap="waiting"
            onClick={onOpenWaiting}
            aria-label={`${pendencyCount} clientes esperando você. Resolver`}
          >
            <span className="attn-dot" aria-hidden="true" />
            <span>
              <span className="tnum">{pendencyCount}</span>{' '}
              <span className="long">clientes esperando</span>
              <span className="mobile-only"> esperando</span>
            </span>
            <span className="go">
              Resolver
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
            </span>
          </button>
        ) : null}
        <span className="demo-user" title={`${DEMO_COMPANY.owner} · ${DEMO_COMPANY.ownerRole}`}>
          <span className="avatar" data-size="sm" aria-hidden="true">
            {DEMO_COMPANY.ownerInitials}
          </span>
        </span>
      </div>
    </header>
  );
}

function DemoMobileBar({ page }: { page: 'hoje' | 'crm' }) {
  const items = NAV_ITEMS.filter((item) =>
    ['hoje', 'conversas', 'crm', 'assistente'].includes(item.page),
  );
  return (
    <nav className="mobile-navigation" aria-label="Navegação mobile">
      {items.map((item) => (
        <span
          key={item.page}
          className={item.page === page ? 'mobile-nav-item active' : 'mobile-nav-item'}
          aria-current={item.page === page ? 'page' : undefined}
        >
          <DemoIcon page={item.page} size={22} />
          <span>{item.short ?? item.label}</span>
        </span>
      ))}
      <span className="mobile-nav-item">
        <DemoIcon page="perfil" size={22} />
        <span>Mais</span>
      </span>
    </nav>
  );
}

/* ---------- Hoje ---------- */

type DemoNeed = {
  id: string;
  kind: 'pendencia' | 'pagamento' | 'orcamento';
  name: string;
  company: string;
  expects: string;
  since: string;
};

function DemoNeedRow({ item, onOpenWaiting }: { item: DemoNeed; onOpenWaiting: () => void }) {
  return (
    <li className="ui-list-row today-need-row" data-testid="demo-need" data-kind={item.kind}>
      <span className="today-avatar" data-tone="2" aria-hidden="true">
        {initials(item.name)}
      </span>
      <div className="ui-list-main today-need-main">
        <span className="ui-list-title">
          <strong>{item.name}</strong>
        </span>
        <span className="today-need-expects">{item.expects}</span>
        <span className="today-need-since">{item.since}</span>
      </div>
      <div className="today-need-actions">
        <Button variant="soft" size="sm" onClick={onOpenWaiting}>
          Resolver
        </Button>
        <button type="button" className="today-need-link" onClick={onOpenWaiting}>
          Conversa
        </button>
      </div>
    </li>
  );
}

const NEED_GROUPS = [
  {
    kind: 'pendencia' as const,
    title: 'Pendências',
    tone: 'brand',
    empty: 'Nenhuma pendência agora.',
  },
  {
    kind: 'pagamento' as const,
    title: 'Pagamentos para confirmar',
    tone: 'success',
    empty: 'Nenhum comprovante esperando.',
  },
  {
    kind: 'orcamento' as const,
    title: 'Orçamentos esperando',
    tone: 'warning',
    empty: 'Nenhum orçamento esperando.',
  },
] as const;

function DemoHome({
  needs,
  sold,
  onOpenWaiting,
}: {
  needs: DemoNeed[];
  sold: boolean;
  onOpenWaiting: () => void;
}) {
  const conversations = 4;
  const sales = sold ? 1 : 0;
  const conversion = sold ? '25,0%' : '0,0%';
  return (
    <div className="ui-page today" data-testid="demo-hoje">
      <div className="today-screen">
        <h1 className="sr-only">Hoje</h1>
        <div className="today-hero" data-period="tarde">
          <span className="today-hero-date">
            <svg
              className="ui-icon today-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
            Quinta-feira, 10 de dezembro
          </span>
          <div className="today-hero-row">
            <div className="today-hero-copy">
              <h1 className="today-hero-title">
                Boa tarde, {DEMO_COMPANY.owner}.{' '}
                <em>
                  {needs.length
                    ? `${needs.length} ${needs.length === 1 ? 'cliente está esperando' : 'clientes estão esperando'} você.`
                    : 'Tudo em dia.'}
                </em>
              </h1>
              <p className="today-hero-sub">
                {needs.length
                  ? 'A IA continua atendendo o resto enquanto você decide.'
                  : 'Sem decisões pendentes. Os números do período estão logo abaixo.'}
              </p>
            </div>
            {needs.length ? (
              <Button variant="primary" size="lg" onClick={onOpenWaiting}>
                Resolver agora
              </Button>
            ) : null}
          </div>
        </div>

        <section className="ui-section" aria-label="O que precisa de você agora">
          <div className="ui-section-head">
            <h2 className="ui-section-title">O que precisa de você agora</h2>
            {needs.length ? (
              <span className="ui-section-meta">Do mais antigo para o mais novo</span>
            ) : null}
          </div>
          <div className="today-needs-grid" data-tour="today-queue">
            {NEED_GROUPS.map((group) => {
              const items = needs.filter((item) => item.kind === group.kind);
              return (
                <div className="today-needs-group" key={group.kind}>
                  <div className="today-needs-head">
                    <span className="today-needs-tile" data-tone={group.tone} aria-hidden="true">
                      <svg
                        className="ui-icon today-icon"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        {group.kind === 'orcamento' ? (
                          <path d="M3 12V4h8l10 10-8 8Z" />
                        ) : group.kind === 'pagamento' ? (
                          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6" />
                        ) : (
                          <path d="M5 21V4h11l-2 4 2 4H5" />
                        )}
                      </svg>
                    </span>
                    {group.title}
                    <span className="today-count-badge">{items.length}</span>
                  </div>
                  {items.length ? (
                    <ul className="ui-list today-need-list">
                      {items.map((item) => (
                        <DemoNeedRow key={item.id} item={item} onOpenWaiting={onOpenWaiting} />
                      ))}
                    </ul>
                  ) : (
                    <div className="ui-list today-need-list">
                      <div className="today-need-empty">
                        <svg
                          className="ui-icon today-icon"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="m5 12.5 4.5 4.5L19 7.5" />
                        </svg>
                        {group.empty}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className="ui-section" aria-label="Métricas do período">
          <div className="ui-section-head">
            <h2 className="ui-section-title">Como foi hoje</h2>
            <div className="today-period ui-tablist" role="group" aria-label="Período">
              <span className="today-period-button ui-tab" aria-pressed="true">
                Hoje
              </span>
              <span className="today-period-button ui-tab" aria-pressed="false">
                7 dias
              </span>
              <span className="today-period-button ui-tab" aria-pressed="false">
                30 dias
              </span>
            </div>
          </div>
          <div className="today-metrics">
            <article className="today-metric" data-metric="conversas" data-testid="demo-metric">
              <span className="today-metric-label">Conversas</span>
              <strong className="today-metric-value">{conversations}</strong>
              <span className="today-metric-note">Com mensagem no período</span>
            </article>
            <article
              className="today-metric"
              data-metric="vendas"
              data-testid="demo-metric"
              data-sold={sold ? 'true' : undefined}
            >
              <span className="today-metric-label">
                Vendas <Badge stage="comprou">Comprou</Badge>
              </span>
              <strong className="today-metric-value">{sales}</strong>
              <span className="today-metric-note">Pagamento confirmado no período</span>
            </article>
            <article className="today-metric" data-metric="conversao" data-testid="demo-metric">
              <span className="today-metric-label">Conversão</span>
              <strong className="today-metric-value">{conversion}</strong>
              <span className="today-metric-note">Comprou ÷ conversas</span>
            </article>
            <article className="today-metric" data-metric="tempo" data-testid="demo-metric">
              <span className="today-metric-label">Tempo de resposta</span>
              <strong className="today-metric-value">
                42 s<small> IA</small>
              </strong>
              <span className="today-metric-note">Você: Sem dado</span>
            </article>
            <article
              className="today-metric"
              data-metric="pendencias"
              data-tone={needs.length ? 'attention' : undefined}
              data-testid="demo-metric"
            >
              <span className="today-metric-label">Pendências abertas</span>
              <strong className="today-metric-value">{needs.length}</strong>
              <span className="today-metric-note">Esperando você agora</span>
            </article>
          </div>
        </section>
      </div>
    </div>
  );
}

/* ---------- CRM ---------- */

function DemoCrm({
  stage,
  quoteSent,
  sold,
  onOpenConfirm,
}: {
  stage: DemoStage;
  quoteSent: boolean;
  sold: boolean;
  onOpenConfirm: () => void;
}) {
  const [activeStage, setActiveStage] = useState<DemoStage>(stage);
  const boardRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => setActiveStage(stage), [stage]);
  // O card muda de coluna: o quadro acompanha para o público ver o movimento.
  useEffect(() => {
    const board = boardRef.current;
    const column = board?.querySelector<HTMLElement>(`[data-col="${stage}"]`);
    column?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [stage]);
  const marcosVisible = stage !== 'Em atendimento';
  const marcosValue =
    stage === 'Aguardando orçamento'
      ? null
      : stage === 'Orçamento enviado'
        ? 'R$ 4.800,00'
        : 'R$ 4.560,00';
  const columnTotal = (column: DemoStage) =>
    column === 'Em atendimento' ? 1 : column === stage && marcosVisible ? 1 : 0;

  return (
    <div className="ui-page crm" data-testid="demo-crm">
      <div className="ui-page-head">
        <div className="ui-page-copy">
          <h1 className="ui-page-title">CRM</h1>
          <p className="ui-page-description">
            Cada contato tem uma Etapa. A IA move o contato sozinha; Comprou só pelo botão{' '}
            <strong>Confirmar pagamento</strong>.
          </p>
        </div>
      </div>

      <section aria-label="Kanban" className="crm-board-section">
        <nav className="crm-stage-tabs" aria-label="Etapas do funil">
          {DEMO_STAGE_COLUMNS.map((column) => (
            <button
              key={column}
              type="button"
              className="crm-stage-tab"
              data-stage={DEMO_STAGE_TONE[column]}
              aria-current={activeStage === column ? 'true' : undefined}
              aria-selected={activeStage === column}
              role="tab"
              onClick={() => setActiveStage(column)}
            >
              {column}
              <span className="crm-stage-count">{columnTotal(column)}</span>
            </button>
          ))}
        </nav>

        <div
          className="board"
          ref={boardRef}
          role="region"
          aria-label="Quadro de contatos por Etapa"
        >
          {DEMO_STAGE_COLUMNS.map((column) => (
            <section
              className="crm-col"
              key={column}
              data-col={column}
              data-stage={DEMO_STAGE_TONE[column]}
              data-active={activeStage === column ? 'true' : undefined}
              aria-label={`Etapa ${column}`}
            >
              <div className="crm-col-head">
                <h3>{column}</h3>
                <span className="crm-col-count">{columnTotal(column)}</span>
              </div>
              <div className="crm-col-sum">
                {column === stage && marcosVisible && marcosValue ? marcosValue : ''}
              </div>
              <div className="crm-col-body">
                {column === 'Em atendimento' ? (
                  <article
                    className="crm-card"
                    data-stage="atendimento"
                    data-testid="demo-card-rafael"
                  >
                    <div className="crm-card-top">
                      <span className="crm-card-open">
                        <span className="avatar" data-size="sm" data-tone="1" aria-hidden="true">
                          RL
                        </span>
                        <span className="crm-card-id">
                          <strong>{DEMO_OTHER_CONTACT.name}</strong>
                          <span>{DEMO_OTHER_CONTACT.phone}</span>
                        </span>
                      </span>
                    </div>
                    <p className="crm-card-interest">Dúvida sobre o certificado da NR-35</p>
                    <div className="crm-card-foot">
                      <span className="ai-chip" data-state="ia">
                        <span className="live-pulse" aria-hidden="true" /> IA ativa
                      </span>
                      <span className="crm-card-meta">
                        <span className="temp" data-temp="morno">
                          <i aria-hidden="true">
                            <b />
                            <b />
                            <b />
                          </i>
                        </span>
                      </span>
                    </div>
                  </article>
                ) : column === stage && marcosVisible ? (
                  <article
                    className="crm-card demo-card-moved"
                    key={stage}
                    data-stage={DEMO_STAGE_TONE[stage]}
                    data-testid="demo-card-marcos"
                  >
                    {stage === 'Comprovante enviado' ? (
                      <div className="crm-card-pending">
                        <span className="attn-dot" aria-hidden="true" />
                        Comprovante para conferir
                      </div>
                    ) : stage === 'Aguardando orçamento' && !quoteSent ? (
                      <div className="crm-card-pending">
                        <span className="attn-dot" aria-hidden="true" />
                        Esperando orçamento
                      </div>
                    ) : null}
                    <div className="crm-card-top">
                      <span className="crm-card-open">
                        <span className="avatar" data-size="sm" data-tone="3" aria-hidden="true">
                          MA
                        </span>
                        <span className="crm-card-id">
                          <strong>{DEMO_CONTACT.name}</strong>
                          <span>{DEMO_CONTACT.phone}</span>
                        </span>
                      </span>
                    </div>
                    <p className="crm-card-interest">{DEMO_CONTACT.interest}</p>
                    {marcosValue ? <p className="crm-card-value">{marcosValue}</p> : null}
                    {stage === 'Comprovante enviado' ? (
                      <div className="crm-card-actions">
                        <Button
                          variant="success"
                          size="sm"
                          data-demo-tap="payment"
                          data-testid="demo-confirm-payment"
                          onClick={onOpenConfirm}
                        >
                          Confirmar pagamento
                        </Button>
                      </div>
                    ) : null}
                    <div className="crm-card-foot">
                      <span className="ai-chip" data-state="ia">
                        <span className="live-pulse" aria-hidden="true" /> IA ativa
                      </span>
                      <span className="crm-card-meta">
                        <span className="temp" data-temp="quente">
                          <i aria-hidden="true">
                            <b />
                            <b />
                            <b />
                          </i>
                        </span>
                      </span>
                    </div>
                  </article>
                ) : (
                  <p className="crm-col-empty">Nenhum contato nesta Etapa.</p>
                )}
              </div>
            </section>
          ))}
        </div>
        <p className="crm-board-note ui-field-hint">
          <svg className="crm-note-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
            <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
          </svg>
          Só <strong>Confirmar pagamento</strong> leva um contato para Comprou. A IA move o contato
          entre as Etapas.
        </p>
      </section>
      {sold ? (
        <p className="demo-sold-note" role="status">
          Venda confirmada · {DEMO_CONTACT.name} entrou em Comprou.
        </p>
      ) : null}
    </div>
  );
}

/* ---------- pop-up de clientes esperando ---------- */

function DemoWaiting({
  quoteSent,
  quoteValue,
  quoteNote,
  onClose,
}: {
  quoteSent: boolean;
  quoteValue: string;
  quoteNote: string;
  onClose: () => void;
}) {
  const resolved = quoteSent ? 1 : 0;
  return (
    <Popup
      open
      onClose={onClose}
      icon="alert"
      size="wide"
      title="Clientes esperando você"
      description="Responda aqui mesmo. A IA continua o resto do atendimento e retoma a venda assim que este assunto for resolvido."
      className="human-attention-popup"
      footer={
        <>
          <span className="human-attention-progress">
            <span>
              {resolved} de 2 {resolved === 1 ? 'resolvido' : 'resolvidos'}
            </span>
            <span className="human-attention-progress-track" aria-hidden="true">
              <i style={{ width: `${(resolved / 2) * 100}%` }} />
            </span>
          </span>
          <Button variant="ghost" onClick={onClose}>
            Resolver depois
          </Button>
        </>
      }
    >
      <ul className="human-attention-list" data-testid="demo-waiting-popup">
        <li className="human-attention-item" data-testid="demo-quote-card">
          <div className="human-attention-head">
            <span className="human-attention-avatar" aria-hidden="true">
              {initials(DEMO_CONTACT.name)}
            </span>
            <div className="human-attention-id">
              <strong>{DEMO_CONTACT.name}</strong>
            </div>
            <div className="human-attention-since">
              <Badge tone="warning">Orçamento</Badge>
              <b>há 38 min</b>
            </div>
          </div>
          <p className="human-attention-expects">
            Orçamento do PGR para 40 funcionários · {DEMO_CONTACT.company}
          </p>
          <div className="human-attention-quote">
            <b>{DEMO_CONTACT.name.split(' ')[0]} perguntou</b>
            {DEMO_CONTACT.request}
          </div>

          <div className="demo-chat" aria-label="Conversa do WhatsApp">
            {demoThread(quoteSent).map((message, index) => (
              <p
                className={`conv-message ${message.from === 'ia' ? 'outbound' : 'inbound'}`}
                key={`${message.time}-${index}`}
              >
                {message.file ? (
                  <span className="demo-chat-file">{message.file}</span>
                ) : (
                  <span>{message.text}</span>
                )}
                <span className="conv-bubble-meta">
                  <time>{message.time}</time>
                </span>
              </p>
            ))}
          </div>

          {quoteSent ? (
            <p className="demo-quote-sent" role="status">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              Orçamento enviado · R$ {DEMO_QUOTE.amount}
            </p>
          ) : (
            <form className="human-attention-form" onSubmit={(event) => event.preventDefault()}>
              <div className="human-attention-row">
                <Field
                  label="Valor"
                  control={(props) => (
                    <span className="human-attention-affix">
                      <span className="human-attention-affix-mark" aria-hidden="true">
                        R$
                      </span>
                      <input
                        {...props}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0,00"
                        value={quoteValue}
                        readOnly
                      />
                    </span>
                  )}
                />
                <Field
                  label="Observação (opcional)"
                  control={(props) => (
                    <input
                      {...props}
                      type="text"
                      autoComplete="off"
                      placeholder="Ex.: inclui visita técnica"
                      value={quoteNote}
                      readOnly
                    />
                  )}
                />
              </div>
              <div className="human-attention-foot">
                <span className="human-attention-hint">
                  A IA envia o valor ao cliente no WhatsApp.
                </span>
                <Button type="submit" variant="primary" disabled={!quoteSent}>
                  Enviar orçamento
                </Button>
              </div>
            </form>
          )}
        </li>

        <li className="human-attention-item" data-testid="demo-question-card">
          <div className="human-attention-head">
            <span className="human-attention-avatar" aria-hidden="true">
              {initials(DEMO_OTHER_CONTACT.name)}
            </span>
            <div className="human-attention-id">
              <strong>{DEMO_OTHER_CONTACT.name}</strong>
            </div>
            <div className="human-attention-since">
              <Badge tone="brand">Pergunta</Badge>
              <b>há 12 min</b>
            </div>
          </div>
          <p className="human-attention-expects">Pergunta sem resposta</p>
          <div className="human-attention-quote">
            <b>{DEMO_OTHER_CONTACT.name.split(' ')[0]} perguntou</b>
            {DEMO_OTHER_CONTACT.question}
          </div>
          <p className="human-attention-hint">
            A IA continua atendendo o resto da conversa enquanto este assunto espera por você.
          </p>
        </li>
      </ul>
    </Popup>
  );
}

/* ---------- pop-up de confirmação de pagamento ---------- */

function DemoConfirmPayment({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Popup
      open
      onClose={onClose}
      icon="shield"
      title="Confirmar pagamento"
      description={`${DEMO_CONTACT.name} · ${DEMO_CONTACT.company}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Voltar
          </Button>
          <Button variant="success" data-testid="demo-do-confirm-payment" onClick={onConfirm}>
            Confirmar pagamento
          </Button>
        </>
      }
    >
      <div className="crm-receipt" aria-label={`Comprovante de ${DEMO_CONTACT.name}`}>
        <div className="human-attention-quote human-attention-receipt">
          <span>Comprovante recebido</span>
          <span>
            Valor combinado: <strong className="human-attention-amount">R$ 4.560,00</strong>
          </span>
        </div>
        <p className="crm-receipt-hint">
          Só você confirma o pagamento. A IA nunca marca uma venda sozinha.
        </p>
      </div>
    </Popup>
  );
}

/* ---------- barra da demonstração ---------- */

function DemoBar({
  step,
  elapsed,
  paused,
  onPause,
  onNext,
  onRestart,
  onExit,
}: {
  step: number;
  elapsed: number;
  paused: boolean;
  onPause: () => void;
  onNext: () => void;
  onRestart: () => void;
  onExit: () => void;
}) {
  const last = step === LAST_STEP;
  const progress = ((step + 1) / DEMO_STEPS.length) * 100;
  return (
    <div
      className="demo-bar"
      role="region"
      aria-label="Demonstração"
      data-testid="demo-bar"
      data-demo-index={step}
      data-demo-last={last ? 'true' : undefined}
    >
      <div className="demo-bar-top">
        <span className="eyebrow">
          Demonstração · {step + 1} de {DEMO_STEPS.length}
        </span>
        <span className="demo-clock tnum">{formatClock(elapsed)}</span>
      </div>
      <p className="demo-caption" data-testid="demo-caption">
        {DEMO_STEPS[step]!.caption}
      </p>
      <div className="demo-progress" aria-hidden="true">
        <i style={{ width: `${progress}%` }} />
      </div>
      <div className="demo-actions">
        {last ? (
          <>
            <button type="button" onClick={onRestart} data-testid="demo-restart">
              Recomeçar
            </button>
            <button type="button" data-primary onClick={onExit} data-testid="demo-exit">
              Sair da demonstração
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onExit} data-testid="demo-exit">
              Sair
            </button>
            <button type="button" aria-pressed={paused} onClick={onPause} data-testid="demo-pause">
              {paused ? 'Continuar' : 'Pausar'}
            </button>
            <button type="button" data-primary onClick={onNext} data-testid="demo-next">
              Próximo
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- a demonstração ---------- */

export function DemoApp({ onExit }: { onExit: () => void }) {
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [stage, setStage] = useState<DemoStage>('Aguardando orçamento');
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [quoteValue, setQuoteValue] = useState('');
  const [quoteNote, setQuoteNote] = useState('');
  const [quoteSent, setQuoteSent] = useState(false);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [tap, setTap] = useState<{ left: number; top: number } | null>(null);
  const mounted = useRef(true);
  const sold = stage === 'Comprou';

  useEffect(() => {
    document.title = 'Demonstração · Pulso';
    return () => {
      document.title = 'Pulso';
    };
  }, []);

  useEffect(() => {
    mounted.current = true;
    const timer = window.setInterval(() => {
      if (mounted.current) setElapsed(Date.now() - startedAt);
    }, 250);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [startedAt]);

  /** Avança sozinho, como o design; pausar cancela o avanço. */
  useEffect(() => {
    const duration = DEMO_STEPS[step]!.duration;
    if (!duration || paused) return;
    const timer = window.setTimeout(() => {
      setStep((current) => Math.min(current + 1, LAST_STEP));
    }, duration);
    return () => window.clearTimeout(timer);
  }, [step, paused]);

  /** Efeitos de cada passo: abrir o pop-up, digitar o valor, mover o card. */
  useEffect(() => {
    const timers: number[] = [];
    if (step === 1) {
      timers.push(window.setTimeout(() => setWaitingOpen(true), 600));
    }
    if (step === 2) {
      setWaitingOpen(true);
      const text = DEMO_QUOTE.amount;
      const note = DEMO_QUOTE.note;
      let index = 0;
      timers.push(
        window.setTimeout(() => {
          const typing = window.setInterval(() => {
            if (index <= text.length) {
              setQuoteValue(text.slice(0, index));
            } else if (index === text.length + 1) {
              setQuoteValue(text);
            } else {
              const noteIndex = index - text.length - 2;
              setQuoteNote(note.slice(0, Math.max(0, noteIndex)));
            }
            index += 1;
            if (index > text.length + note.length + 2) {
              window.clearInterval(typing);
              timers.push(window.setTimeout(() => setQuoteSent(true), 350));
            }
          }, 45);
          timers.push(typing);
        }, 400),
      );
    }
    if (step === 3) {
      setWaitingOpen(false);
      timers.push(window.setTimeout(() => setStage('Orçamento enviado'), 900));
    }
    if (step === 4) {
      timers.push(window.setTimeout(() => setStage('Aguardando pagamento'), 900));
    }
    if (step === 5) {
      timers.push(window.setTimeout(() => setStage('Comprovante enviado'), 900));
    }
    if (step === 6) {
      timers.push(window.setTimeout(() => setConfirmOpen(true), 900));
    }
    if (step === 7) {
      timers.push(
        window.setTimeout(() => {
          setConfirmOpen(false);
          setStage('Comprou');
        }, 700),
      );
    }
    return () => {
      timers.forEach((timer) => {
        window.clearTimeout(timer);
        window.clearInterval(timer);
      });
    };
  }, [step]);

  /** O "toque" da demonstração: um círculo no elemento que a IA está tocando. */
  useEffect(() => {
    if (step !== 1 && step !== 6) {
      setTap(null);
      return;
    }
    const selector = step === 1 ? '[data-demo-tap="waiting"]' : '[data-demo-tap="payment"]';
    const timer = window.setTimeout(() => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) return;
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const rect = element.getBoundingClientRect();
      setTap({ left: rect.left + rect.width / 2, top: rect.top + rect.height / 2 });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [step]);

  function restart() {
    setStep(0);
    setPaused(false);
    setStage('Aguardando orçamento');
    setWaitingOpen(false);
    setConfirmOpen(false);
    setQuoteValue('');
    setQuoteNote('');
    setQuoteSent(false);
    setStartedAt(Date.now());
    setElapsed(0);
    setTap(null);
  }

  function next() {
    setPaused(false);
    setStep((current) => Math.min(current + 1, LAST_STEP));
  }

  const needs: DemoNeed[] = [];
  if (!quoteSent) {
    needs.push({
      id: 'orcamento',
      kind: 'orcamento',
      name: DEMO_CONTACT.name,
      company: DEMO_CONTACT.company,
      expects: 'Orçamento do PGR para 40 funcionários',
      since: 'há 38 min',
    });
  }
  needs.push({
    id: 'pergunta',
    kind: 'pendencia',
    name: DEMO_OTHER_CONTACT.name,
    company: DEMO_OTHER_CONTACT.company,
    expects: 'Pergunta sobre o certificado da NR-35',
    since: 'há 12 min',
  });
  if (stage === 'Comprovante enviado') {
    needs.push({
      id: 'comprovante',
      kind: 'pagamento',
      name: DEMO_CONTACT.name,
      company: DEMO_CONTACT.company,
      expects: 'Comprovante recebido · R$ 4.560,00',
      since: 'agora',
    });
  }

  const screen = DEMO_STEPS[step]!.screen;

  return (
    <div className="app-shell demo-shell" data-testid="demo-app" data-demo-index={step}>
      <DemoSidebar page={screen} pendencyCount={needs.length} />
      <main className="app-main" tabIndex={-1}>
        <div className="app-main-inner">
          <DemoHeader pendencyCount={needs.length} onOpenWaiting={() => setWaitingOpen(true)} />
          {screen === 'hoje' ? (
            <DemoHome needs={needs} sold={sold} onOpenWaiting={() => setWaitingOpen(true)} />
          ) : (
            <DemoCrm
              stage={stage}
              quoteSent={quoteSent}
              sold={sold}
              onOpenConfirm={() => setConfirmOpen(true)}
            />
          )}
        </div>
      </main>
      <DemoMobileBar page={screen} />
      <DemoBar
        step={step}
        elapsed={elapsed}
        paused={paused}
        onPause={() => setPaused((current) => !current)}
        onNext={next}
        onRestart={restart}
        onExit={onExit}
      />
      {waitingOpen && !sold ? (
        <DemoWaiting
          quoteSent={quoteSent}
          quoteValue={quoteValue}
          quoteNote={quoteNote}
          onClose={() => setWaitingOpen(false)}
        />
      ) : null}
      {confirmOpen ? (
        <DemoConfirmPayment
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => {
            setConfirmOpen(false);
            setStage('Comprou');
          }}
        />
      ) : null}
      {tap ? (
        <span
          className="demo-tap"
          style={{ left: `${tap.left}px`, top: `${tap.top}px` }}
          aria-hidden="true"
          onAnimationEnd={() => setTap(null)}
        />
      ) : null}
    </div>
  );
}
