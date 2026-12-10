import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { apiFetch } from './api.js';
import { Button, Field, Icon } from './ui/index.js';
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

/**
 * Moldura de todas as telas de acesso: a marca solta no fundo, do lado do
 * formulário. Um único cartão — nada de card dentro de card. O lado da marca
 * esconde pontos e parágrafo no celular para o formulário caber sem rolagem
 * horizontal.
 */
export function AccessShell({
  titleId,
  eyebrow,
  children,
}: {
  titleId: string;
  eyebrow?: string;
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
              Ela responde, conduz a venda com o seu catálogo e as suas regras, e chama você só
              quando a decisão é sua.
            </p>
          </div>
          <ul className="access-points">
            <li>
              <span className="access-point-tile" aria-hidden="true">
                <Icon name="chat" />
              </span>
              Responde todo cliente que escrever, na hora
            </li>
            <li>
              <span className="access-point-tile" aria-hidden="true">
                <Icon name="shield" />
              </span>
              Orçamento, condição e pagamento passam por você
            </li>
            <li>
              <span className="access-point-tile" aria-hidden="true">
                <Icon name="sparkles" />
              </span>
              Você configura conversando, testa e só depois liga
            </li>
          </ul>
        </section>
        <section className="access-side">
          <div className="access-card" aria-labelledby={titleId}>
            {eyebrow ? <span className="eyebrow access-card-eyebrow">{eyebrow}</span> : null}
            {children}
          </div>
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
