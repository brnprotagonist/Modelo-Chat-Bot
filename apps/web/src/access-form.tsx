import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { apiFetch } from './api.js';
import { Button, Field } from './ui/index.js';
import './access-form.css';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const RESEND_COOLDOWN_SECONDS = 60;

/** E-mail sempre sem espaços e em minúsculas antes de sair do navegador. */
export function normalizeEmail(value: FormDataEntryValue | null): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

export function passwordProblem(password: string): string | null {
  if (!password) return 'Informe uma senha.';
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `A senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `A senha pode ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`;
  }
  return null;
}

export type PasswordStrength = { score: 1 | 2 | 3; label: 'Fraca' | 'Média' | 'Forte' };

/** Indicação simples por tamanho e variedade, sem biblioteca. */
export function passwordStrength(password: string): PasswordStrength {
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(password),
  ).length;
  if (password.length < PASSWORD_MIN_LENGTH) return { score: 1, label: 'Fraca' };
  if (password.length >= 12 && variety >= 3) return { score: 3, label: 'Forte' };
  return { score: 2, label: 'Média' };
}

const authErrorMessages: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'E-mail ou senha inválidos.',
  INVALID_PASSWORD: 'E-mail ou senha inválidos.',
  EMAIL_NOT_VERIFIED: 'Confirme seu e-mail para entrar.',
  USER_ALREADY_EXISTS: 'Já existe uma conta com este e-mail. Entre ou redefina a senha.',
  PASSWORD_TOO_SHORT: `A senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`,
  PASSWORD_TOO_LONG: `A senha pode ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`,
  TOO_MANY_ATTEMPTS: 'Muitas tentativas. Tente de novo em alguns minutos.',
  TURNSTILE_FAILED: 'Não foi possível confirmar que você não é um robô. Tente de novo.',
  INVALID_OTP: 'Código incorreto ou expirado',
  OTP_EXPIRED: 'Código incorreto ou expirado',
};

export function authErrorMessage(code: unknown): string | null {
  return typeof code === 'string' ? (authErrorMessages[code] ?? null) : null;
}

function waitMessage(retryAfterSeconds: unknown): string | null {
  if (typeof retryAfterSeconds !== 'number' || !Number.isFinite(retryAfterSeconds)) return null;
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Muitas tentativas. Tente de novo em ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}.`;
}

/** Traduz o erro do Neon Auth; nenhum código técnico chega à tela. */
export async function readAuthError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    retryAfterSeconds?: unknown;
  } | null;
  if (body?.code === 'TOO_MANY_ATTEMPTS') {
    const retryAfter =
      waitMessage(body.retryAfterSeconds) ??
      waitMessage(Number(response.headers.get('retry-after')) || null);
    if (retryAfter) return retryAfter;
  }
  return authErrorMessage(body?.code) ?? fallback;
}

export async function sendVerificationCode(
  email: string,
  type: 'email-verification' | 'forget-password',
): Promise<boolean> {
  const response = await apiFetch('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, type }),
  });
  return response.ok;
}

/* ---------- prévia ilustrativa do atendimento (marketing de entrar.html) ---- */

type DemoSegment = {
  label: string;
  icon: ReactNode;
  avatar: string;
  title: string;
  chips: Array<{ icon: ReactNode; label: string; detail: string }>;
  lines: Array<{ dir: 'in' | 'out' | 'sys'; text: string; time?: string }>;
};

const clockIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);
const bellIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4Z" />
    <path d="M10 21h4" />
  </svg>
);
const gridIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <path d="M14 14h3v3h-3zM18 18h3v3h-3z" />
  </svg>
);

const bookIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Z" />
    <path d="M4 19V5M8 7h6" />
  </svg>
);
const heartIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
    <path d="M8 11h2l1-2 2 4 1-2h2" />
  </svg>
);
const sofaIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 11V9a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v2" />
    <path d="M3 12a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3Z" />
    <path d="M5 17v2M19 17v2" />
  </svg>
);
const shirtIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M8 3 3 6l2 4 2-1v11h10V9l2 1 2-4-5-3a4 4 0 0 1-8 0Z" />
  </svg>
);
const pawIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="7" cy="10" r="2" />
    <circle cx="17" cy="10" r="2" />
    <circle cx="10" cy="6" r="2" />
    <circle cx="14" cy="6" r="2" />
    <path d="M12 12c-3 0-5 3-5 5a2 2 0 0 0 2 2c1 0 2-.6 3-.6s2 .6 3 .6a2 2 0 0 0 2-2c0-2-2-5-5-5Z" />
  </svg>
);
const checkChipIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
const calendarChipIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);
const moneyChipIcon = (
  <svg
    className="ui-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);

/**
 * Exemplos do design (entrar.html): texto fixo de marketing, não dado da
 * empresa. A conversa mostra como a IA atende em cada tipo de negócio.
 */
const DEMO_SEGMENTS: DemoSegment[] = [
  {
    label: 'Treinamentos',
    icon: bookIcon,
    avatar: 'BT',
    title: 'Joy · Blessing Treinamentos',
    chips: [
      { icon: checkChipIcon, label: 'Pagamento confirmado', detail: 'Comprou · R$ 855,00' },
      { icon: bellIcon, label: 'A IA chamou você', detail: 'Condição fora da política' },
    ],
    lines: [
      { dir: 'out', text: 'Oi! Quanto custa o treinamento de NR-35?', time: '09:41' },
      {
        dir: 'in',
        text: 'Oi! O NR-35 sai R$ 150,00 por pessoa, com certificado. Pra quantas pessoas seria?',
        time: '09:41',
      },
      { dir: 'out', text: 'Somos 12. Dá pra parcelar em 6x?', time: '09:42' },
      {
        dir: 'in',
        text: 'Hoje parcelamos em até 3x. Vou ver com a equipe e já te falo!',
        time: '09:42',
      },
      { dir: 'sys', text: 'A IA chamou você · condição fora da política' },
    ],
  },
  {
    label: 'Clínica',
    icon: heartIcon,
    avatar: 'CA',
    title: 'Lia · Clínica Aurora Dermato',
    chips: [
      { icon: calendarChipIcon, label: 'Consulta marcada', detail: 'Sexta, 10h · Google Agenda' },
      { icon: bellIcon, label: 'A IA chamou você', detail: 'Comprovante do sinal' },
    ],
    lines: [
      {
        dir: 'out',
        text: 'Boa tarde! Tem horário pra limpeza de pele essa semana?',
        time: '14:05',
      },
      {
        dir: 'in',
        text: 'Boa tarde! Tenho quinta às 15h ou sexta às 10h. A limpeza custa R$ 180,00. Qual fica melhor?',
        time: '14:05',
      },
      { dir: 'out', text: 'Sexta às 10h!', time: '14:06' },
      {
        dir: 'in',
        text: 'Reservado! Pra confirmar, é só um sinal de R$ 50,00 no Pix. Te mando a chave?',
        time: '14:06',
      },
      { dir: 'sys', text: 'A IA marcou na agenda · sexta, 10h' },
    ],
  },
  {
    label: 'Tapeçaria',
    icon: sofaIcon,
    avatar: 'AE',
    title: 'Nina · Arte Estofados',
    chips: [
      { icon: moneyChipIcon, label: 'Orçamento aprovado', detail: 'Reforma de sofá · R$ 1.450,00' },
      { icon: bellIcon, label: 'A IA chamou você', detail: 'Orçamento com foto' },
    ],
    lines: [
      { dir: 'out', text: 'Oi, vocês reformam sofá de 3 lugares?', time: '10:12' },
      {
        dir: 'in',
        text: 'Reformamos sim! Me manda uma foto do sofá e diz se quer trocar só o tecido ou a espuma também?',
        time: '10:12',
      },
      { dir: 'out', text: 'Tecido e espuma, por favor.', time: '10:14' },
      {
        dir: 'in',
        text: 'Recebi! Vou passar pro responsável calcular e já te retorno com o orçamento.',
        time: '10:14',
      },
      { dir: 'sys', text: 'A IA chamou você · orçamento fora do catálogo' },
    ],
  },
  {
    label: 'Loja de roupas',
    icon: shirtIcon,
    avatar: 'LA',
    title: 'Bia · Linho & Algodão',
    chips: [
      { icon: checkChipIcon, label: 'Venda confirmada', detail: 'Vestido de linho · R$ 180,40' },
      { icon: bellIcon, label: 'A IA chamou você', detail: 'Comprovante para conferir' },
    ],
    lines: [
      { dir: 'out', text: 'Esse vestido azul ainda tem no M?', time: '19:20' },
      {
        dir: 'in',
        text: 'Tem sim! O vestido de linho azul no M sai R$ 189,90. No Pix fica R$ 180,40. Quer que eu separe?',
        time: '19:20',
      },
      { dir: 'out', text: 'Quero! Mando o comprovante aqui?', time: '19:21' },
      {
        dir: 'in',
        text: 'Isso! Assim que chegar, a equipe confere e eu te aviso do envio.',
        time: '19:21',
      },
      { dir: 'sys', text: 'A IA chamou você · comprovante para conferir' },
    ],
  },
  {
    label: 'Pet shop',
    icon: pawIcon,
    avatar: 'BB',
    title: 'Duda · Banho Bom Pet',
    chips: [
      { icon: calendarChipIcon, label: 'Horário marcado', detail: 'Amanhã, 14h · Banho e tosa' },
      { icon: checkChipIcon, label: 'Lembrete agendado', detail: 'Amanhã, 8h' },
    ],
    lines: [
      { dir: 'out', text: 'Oi! Quanto é banho e tosa pra um shih-tzu?', time: '16:30' },
      {
        dir: 'in',
        text: 'Oi! Banho e tosa pra porte pequeno sai R$ 85,00. Tenho amanhã às 9h ou às 14h. Qual prefere?',
        time: '16:30',
      },
      { dir: 'out', text: '14h, por favor', time: '16:31' },
      {
        dir: 'in',
        text: 'Marcado pra amanhã às 14h! Te mando um lembrete de manhã.',
        time: '16:31',
      },
      { dir: 'sys', text: 'A IA marcou na agenda · amanhã, 14h' },
    ],
  },
];

function Ticks() {
  return (
    <svg className="wa-ticks" viewBox="0 0 18 11" aria-hidden="true">
      <path d="M1 6.2 4 9.2 11 1.6" />
      <path d="M7.4 8.6 8 9.2 15 1.6" />
    </svg>
  );
}

/** Cartão de conversa e as pílulas de segmento do design. */
function AccessDemoStage() {
  const [index, setIndex] = useState(0);
  const segment = DEMO_SEGMENTS[index] ?? DEMO_SEGMENTS[0]!;
  return (
    <div className="access-stage">
      <div className="access-stage-row" aria-hidden="true">
        <div className="access-preview">
          <div className="wa-head">
            <span className="wa-avatar">{segment.avatar}</span>
            <div className="wa-id">
              <strong>{segment.title}</strong>
              <span>online</span>
            </div>
          </div>
          <div className="wa-body">
            {segment.lines.map((line) =>
              line.dir === 'sys' ? (
                <span className="wa-system" key={line.text}>
                  {line.text}
                </span>
              ) : (
                <div className="wa-msg tail" data-dir={line.dir} key={`${line.time}-${line.text}`}>
                  <span className="wa-text">{line.text}</span>
                  <span className="wa-meta">
                    {line.time}
                    {line.dir === 'out' ? <Ticks /> : null}
                  </span>
                </div>
              ),
            )}
          </div>
        </div>
        {segment.chips.map((chip, position) => (
          <div className={`float-chip c${position + 1}`} key={chip.label}>
            <span className="ic">{chip.icon}</span>
            <span>
              {chip.label}
              <small>{chip.detail}</small>
            </span>
          </div>
        ))}
      </div>
      <div className="scen">
        <div className="scen-label">
          <span className="eyebrow" id="access-scen-title">
            Veja a IA atendendo outros negócios
          </span>
        </div>
        <div
          className="scen-pills"
          role="group"
          aria-labelledby="access-scen-title"
          data-testid="access-segment-chips"
        >
          {DEMO_SEGMENTS.map((item, position) => (
            <button
              className="scen-pill"
              type="button"
              key={item.label}
              aria-pressed={position === index}
              onClick={() => setIndex(position)}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Abas Entrar / Criar conta do topo do cartão. */
export function AccessTabs({
  active,
  onSelect,
}: {
  active: 'entrar' | 'criar';
  onSelect: (tab: 'entrar' | 'criar') => void;
}) {
  const tabs: Array<{ id: 'entrar' | 'criar'; label: string }> = [
    { id: 'entrar', label: 'Entrar' },
    { id: 'criar', label: 'Criar conta' },
  ];
  return (
    <div className="ui-tablist access-tabs" role="tablist" aria-label="Entrar ou criar conta">
      {tabs.map((tab) => (
        <button
          className="ui-tab"
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          tabIndex={tab.id === active ? 0 : -1}
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Moldura de todas as telas de acesso: a marca solta no fundo, do lado do
 * formulário. Um único cartão — nada de card dentro de card. O lado da marca
 * esconde pontos e parágrafo no celular para o formulário caber sem rolagem
 * horizontal.
 */
export function AccessShell({
  titleId,
  eyebrow,
  title,
  subtitle,
  tabs,
  children,
}: {
  titleId: string;
  eyebrow?: string;
  /** Título dentro do cartão, no lugar do h1 das telas que já têm um. */
  title?: string;
  subtitle?: string;
  tabs?: { active: 'entrar' | 'criar'; onSelect: (tab: 'entrar' | 'criar') => void };
  children: ReactNode;
}) {
  return (
    <main className="access-page">
      <div className="access-ornament" aria-hidden="true">
        <span className="access-ornament-dots" />
        <span className="access-ring access-ring-3" />
        <span className="access-ring access-ring-2" />
        <span className="access-ring access-ring-1" />
        <svg className="access-ornament-mark" viewBox="0 0 160 160" focusable="false">
          <g fill="none" strokeWidth="10" strokeLinecap="square" strokeLinejoin="round">
            <path d="M30 25h63c27 0 41 14 41 38s-14 38-41 38H30V25Z" />
            <path d="M30 66h55" />
            <path d="M30 101v31l31-31" />
          </g>
        </svg>
      </div>
      <div className="access-layout">
        <section className="access-brand" aria-label="Sobre a Pulso">
          <span className="brand-wordmark access-wordmark" role="img" aria-label="Pulso" />
          <div className="access-pitch">
            <span className="eyebrow access-eyebrow">Vendedor virtual no WhatsApp</span>
            <p className="access-pitch-title">
              Sua vendedora atende no WhatsApp <em>enquanto você trabalha.</em>
            </p>
            <p className="access-pitch-text">
              Ela responde, conduz a venda com o seu catálogo e a sua política, e chama você só
              quando a decisão é sua.
            </p>
          </div>
          <ul className="access-points">
            <li>
              <span className="access-point-tile" aria-hidden="true">
                {clockIcon}
              </span>
              Atende 24 horas, todo cliente que escrever
            </li>
            <li>
              <span className="access-point-tile" aria-hidden="true">
                {bellIcon}
              </span>
              Orçamento, condição e pagamento passam por você
            </li>
            <li>
              <span className="access-point-tile" aria-hidden="true">
                {gridIcon}
              </span>
              Teste grátis de 7 dias, depois pagamento por Pix
            </li>
          </ul>
          <AccessDemoStage />
        </section>
        <section className="access-side" aria-labelledby={titleId}>
          <div className="access-card" id="auth-card" tabIndex={-1}>
            {title ? (
              <div className="access-card-head">
                <h1 id={titleId}>{title}</h1>
                {subtitle ? <p>{subtitle}</p> : null}
              </div>
            ) : null}
            {tabs ? <AccessTabs active={tabs.active} onSelect={tabs.onSelect} /> : null}
            {eyebrow ? <span className="eyebrow access-card-eyebrow">{eyebrow}</span> : null}
            {children}
          </div>
          <p className="access-legal access-legal-note">
            Seus dados e os das conversas são da sua empresa. Seguimos a LGPD.
          </p>
        </section>
      </div>
    </main>
  );
}

/** Espera publicada pelo 429 da API; expira junto com o bloqueio. */
function waitFromCookie(): number | null {
  if (typeof document === 'undefined') return null;
  const entry = document.cookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith('pulso_auth_wait='));
  if (!entry) return null;
  const seconds = Number(entry.slice('pulso_auth_wait='.length));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** Erro do formulário: anunciado e com o foco levado até ele. */
export function AccessError({ message }: { message?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const waited = message === 'E-mail ou senha inválidos.' ? waitFromCookie() : null;
  const shown =
    waited === null
      ? message
      : `Muitas tentativas. Tente de novo em ${Math.max(1, Math.ceil(waited / 60))} ${
          Math.ceil(waited / 60) === 1 ? 'minuto' : 'minutos'
        }.`;
  useEffect(() => {
    if (shown) ref.current?.focus();
  }, [shown]);
  if (!shown) return null;
  return (
    <p className="access-error" role="alert" aria-live="assertive" tabIndex={-1} ref={ref}>
      {shown}
    </p>
  );
}

export function AccessNotice({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="access-notice" role="status" aria-live="polite">
      {message}
    </p>
  );
}

type AccessTextFieldProps = {
  name: string;
  label: string;
  autoComplete: string;
  type?: 'text' | 'email';
  hint?: string;
  error?: string;
  autoFocus?: boolean;
  required?: boolean;
  defaultValue?: string;
  value?: string;
  readOnly?: boolean;
};

export function AccessTextField({
  name,
  label,
  autoComplete,
  type = 'text',
  hint,
  error,
  autoFocus,
  required = true,
  defaultValue,
  value,
  readOnly,
}: AccessTextFieldProps) {
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      control={(props) => (
        <input
          {...props}
          name={name}
          type={type}
          autoComplete={autoComplete}
          autoCapitalize={type === 'email' ? 'none' : undefined}
          spellCheck={type === 'email' ? false : undefined}
          autoFocus={autoFocus}
          required={required}
          readOnly={readOnly}
          defaultValue={defaultValue}
          value={value}
        />
      )}
    />
  );
}

type AccessPasswordFieldProps = {
  name: string;
  label: string;
  autoComplete: 'current-password' | 'new-password';
  hint?: string;
  error?: string;
  autoFocus?: boolean;
  required?: boolean;
  defaultValue?: string;
  /** Mostra a indicação de força para senhas novas. */
  showStrength?: boolean;
};

export function AccessPasswordField({
  name,
  label,
  autoComplete,
  hint,
  error,
  autoFocus,
  required = true,
  defaultValue,
  showStrength = false,
}: AccessPasswordFieldProps) {
  const fieldId = useId();
  const strengthId = `${fieldId}-strength`;
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState(defaultValue ?? '');
  const strength = passwordStrength(value);

  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      id={fieldId}
      control={(props) => (
        <>
          <div className="access-password">
            <input
              {...props}
              aria-describedby={
                showStrength
                  ? [props['aria-describedby'], strengthId].filter(Boolean).join(' ')
                  : props['aria-describedby']
              }
              name={name}
              type={visible ? 'text' : 'password'}
              autoComplete={autoComplete}
              autoFocus={autoFocus}
              required={required}
              maxLength={PASSWORD_MAX_LENGTH}
              defaultValue={defaultValue}
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
            />
            <button
              className="access-password-toggle"
              type="button"
              aria-pressed={visible}
              aria-controls={fieldId}
              onClick={() => setVisible((current) => !current)}
            >
              <span className="sr-only">{visible ? 'Ocultar senha' : 'Mostrar senha'}</span>
              <svg
                className="ui-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
                {visible ? <path d="m4 19 15-15" /> : null}
              </svg>
            </button>
          </div>
          {showStrength ? (
            <p
              className="access-strength"
              id={strengthId}
              data-strength={value ? strength.score : undefined}
              aria-live="polite"
            >
              <span className="access-strength-bars" aria-hidden="true">
                <span className="access-strength-bar" />
                <span className="access-strength-bar" />
                <span className="access-strength-bar" />
              </span>
              <span className="access-strength-label">
                {value ? (
                  <>
                    Força da senha: <strong>{strength.label}</strong>
                  </>
                ) : (
                  `Use ${PASSWORD_MIN_LENGTH} caracteres ou mais.`
                )}
              </span>
            </p>
          ) : null}
        </>
      )}
    />
  );
}

export function AccessCodeField({
  name = 'code',
  label = 'Código',
  hint = '6 dígitos',
  autoFocus = true,
}: {
  name?: string;
  label?: string;
  hint?: string;
  autoFocus?: boolean;
}) {
  return (
    <Field
      label={label}
      hint={hint}
      control={(props) => (
        <input
          {...props}
          className={`${props.className} access-code`}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          autoFocus={autoFocus}
          required
          onInput={(event) => {
            const input = event.currentTarget;
            const digits = input.value.replace(/\D/g, '').slice(0, 6);
            if (input.value !== digits) input.value = digits;
          }}
        />
      )}
    />
  );
}

/** Botão principal de cada tela, com o carregamento no próprio rótulo. */
export function AccessSubmit({
  busy,
  label,
  busyLabel,
  disabled = false,
}: {
  busy: boolean;
  label: string;
  busyLabel: string;
  disabled?: boolean;
}) {
  return (
    <Button
      type="submit"
      variant="primary"
      disabled={busy || disabled}
      aria-busy={busy || undefined}
    >
      {busy ? busyLabel : label}
    </Button>
  );
}

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-script';

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
  reset: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Chave pública do Turnstile; sem ela o widget não aparece (#368). */
export const turnstileSiteKey = String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();

let turnstileLoader: Promise<TurnstileApi | null> | null = null;

function loadTurnstile(): Promise<TurnstileApi | null> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  turnstileLoader ??= new Promise((resolve) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement('script');
    const done = () => resolve(window.turnstile ?? null);
    script.addEventListener('load', done, { once: true });
    script.addEventListener('error', () => resolve(null), { once: true });
    if (!existing) {
      script.id = TURNSTILE_SCRIPT_ID;
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
  return turnstileLoader;
}

/**
 * Widget do Turnstile no cadastro e no "esqueci a senha". Sem
 * `VITE_TURNSTILE_SITE_KEY` nada é renderizado, então o fluxo continua igual ao
 * de hoje.
 */
export function TurnstileWidget({
  action = 'signup',
  siteKey = turnstileSiteKey,
  onToken,
  onError,
}: {
  action?: string;
  siteKey?: string;
  onToken: (token: string) => void;
  onError?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const tokenHandler = useRef(onToken);
  const errorHandler = useRef(onError);
  tokenHandler.current = onToken;
  errorHandler.current = onError;

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    let widgetId: string | null = null;
    void loadTurnstile().then((turnstile) => {
      if (cancelled || !turnstile || !container.current) {
        if (!cancelled && !turnstile) errorHandler.current?.();
        return;
      }
      widgetId = turnstile.render(container.current, {
        sitekey: siteKey,
        action,
        callback: (token) => tokenHandler.current(token),
        'expired-callback': () => tokenHandler.current(''),
        'error-callback': () => {
          tokenHandler.current('');
          errorHandler.current?.();
        },
      });
    });
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [action, siteKey]);

  if (!siteKey) return null;
  return <div ref={container} data-testid="turnstile-widget" />;
}

/** Ação secundária da tela: reenviar código, trocar de e-mail, voltar. */
export function AccessLink({
  children,
  onClick,
  disabled,
  inline = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  inline?: boolean;
}) {
  return (
    <button
      className={inline ? 'access-link access-link-inline' : 'access-link'}
      type="button"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Rodapé da tela de login com o link público da política de privacidade. */
export function AccessLegalFooter() {
  return (
    <p className="access-legal">
      <a href="/privacidade/">Política de privacidade</a>
    </p>
  );
}

/** "Entrando como <e-mail> · Usar outro e-mail" em toda etapa do cadastro. */
export function AccessIdentity({
  email,
  onSwitch,
  busy,
  switchLabel = 'Usar outro e-mail',
}: {
  email: string;
  onSwitch: () => void;
  busy?: boolean;
  switchLabel?: string;
}) {
  return (
    <p className="access-identity">
      Entrando como {email} ·{' '}
      <AccessLink inline disabled={busy} onClick={onSwitch}>
        {switchLabel}
      </AccessLink>
    </p>
  );
}

/**
 * Tela do código de 6 dígitos, compartilhada pelo cadastro (#369), pelo login de
 * conta não confirmada e pelo convite (#370). O pai decide o que fazer depois do
 * código certo — criar empresa, entrar no painel ou aceitar o convite.
 */
export function AccessCodeStep({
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
          setError(await readAuthError(response, 'Código incorreto ou expirado'));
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
      if (await sendVerificationCode(email, 'email-verification')) {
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
      <form className="access-form" onSubmit={verifyEmail}>
        <AccessCodeField />
        <AccessError message={error} />
        <AccessNotice message={notice} />
        <AccessSubmit busy={verifying} label="Confirmar" busyLabel="Confirmando…" />
        <AccessLink disabled={resendSeconds > 0 || resending} onClick={() => void resendCode()}>
          {resending
            ? 'Enviando…'
            : resendSeconds > 0
              ? `Reenviar código em ${resendSeconds} s`
              : 'Reenviar código'}
        </AccessLink>
      </form>
      <p className="access-hint">Não chegou? Veja o spam ou corrija o e-mail.</p>
      <AccessIdentity
        email={email}
        onSwitch={() => void switchEmail()}
        busy={switching}
        switchLabel={switchEmailLabel}
      />
    </>
  );
}

/**
 * "Esqueci ou quero definir minha senha": e-mail e, com a site key, o Turnstile.
 * O pai envia o pedido e devolve `false` quando a tentativa falhou; aí o widget
 * é refeito, porque o token do Turnstile vale uma vez só.
 */
export function ForgotPasswordForm({
  busy,
  error,
  notice,
  siteKey = turnstileSiteKey,
  onSubmit,
  onBack,
}: {
  busy: boolean;
  error?: string;
  notice?: string;
  siteKey?: string;
  onSubmit: (input: { email: string; turnstileToken: string }) => Promise<boolean>;
  onBack: () => void;
}) {
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetRound, setWidgetRound] = useState(0);
  const [widgetError, setWidgetError] = useState('');
  const turnstileRequired = siteKey !== '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = normalizeEmail(new FormData(event.currentTarget).get('email'));
    if (await onSubmit({ email, turnstileToken })) return;
    setTurnstileToken('');
    setWidgetRound((round) => round + 1);
  }

  return (
    <>
      <h1 id="login-title">Redefinir senha</h1>
      <p>Informe seu e-mail e enviaremos um código de 6 dígitos.</p>
      <form className="access-form" onSubmit={(event) => void submit(event)}>
        <AccessTextField name="email" label="E-mail" type="email" autoComplete="email" autoFocus />
        <TurnstileWidget
          key={widgetRound}
          action="password-reset"
          siteKey={siteKey}
          onToken={(token) => {
            setTurnstileToken(token);
            if (token) setWidgetError('');
          }}
          onError={() =>
            setWidgetError('Não foi possível carregar a verificação. Recarregue a página.')
          }
        />
        <AccessError message={widgetError || error} />
        <AccessNotice message={notice} />
        <AccessSubmit
          busy={busy}
          label="Enviar código"
          busyLabel="Enviando…"
          disabled={turnstileRequired && !turnstileToken}
        />
        <AccessLink onClick={onBack}>Voltar para login</AccessLink>
      </form>
    </>
  );
}
