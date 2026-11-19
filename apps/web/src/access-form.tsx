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

/** Moldura de todas as telas de acesso: marca, título e um único cartão. */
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
      <section className="access-card" aria-labelledby={titleId}>
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        {children}
      </section>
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
              {visible ? 'Ocultar senha' : 'Mostrar senha'}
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
              {value ? (
                <>
                  Força da senha: <strong>{strength.label}</strong>
                </>
              ) : (
                `Use ${PASSWORD_MIN_LENGTH} caracteres ou mais.`
              )}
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

export type SocialSignInResult = { error: string | null; returnedFromProvider: boolean };

export const GOOGLE_ACCOUNT_HAS_PASSWORD_MESSAGE =
  'Esta conta usa e-mail e senha — entre por aqui.';

/** Códigos do retorno do OAuth; nunca mostramos o código técnico na tela. */
export function socialCallbackError(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code === 'account_not_linked') return GOOGLE_ACCOUNT_HAS_PASSWORD_MESSAGE;
  return 'Não foi possível entrar com o Google. Entre com e-mail e senha.';
}

const SOCIAL_CALLBACK_PARAM = 'neon_auth_session_verifier';

let socialCallback: Promise<SocialSignInResult> | null = null;

/**
 * O Google volta ao domínio do Neon e só depois ao painel, com o verificador que
 * troca a sessão no nosso domínio. A troca acontece uma única vez por carga.
 */
export function completeSocialSignIn(): Promise<SocialSignInResult> {
  socialCallback ??= finishSocialSignIn();
  return socialCallback;
}

async function finishSocialSignIn(): Promise<SocialSignInResult> {
  if (typeof window === 'undefined') return { error: null, returnedFromProvider: false };
  const url = new URL(window.location.href);
  const verifier = url.searchParams.get(SOCIAL_CALLBACK_PARAM);
  const errorCode = url.searchParams.get('error');
  const returnedFromProvider = Boolean(verifier) || Boolean(errorCode);
  if (!returnedFromProvider) return { error: null, returnedFromProvider: false };
  let message = socialCallbackError(errorCode);
  try {
    if (verifier) {
      // `disableCookieCache` garante que o verificador chega ao Neon Auth.
      const response = await apiFetch(
        `/api/auth/get-session?${SOCIAL_CALLBACK_PARAM}=${encodeURIComponent(verifier)}&disableCookieCache=true`,
      );
      if (!response.ok) message ??= 'Não foi possível entrar com o Google. Tente novamente.';
    }
  } catch {
    message ??= 'Não foi possível entrar com o Google. Tente novamente.';
  }
  for (const key of [SOCIAL_CALLBACK_PARAM, 'error', 'error_description']) {
    url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return { error: message, returnedFromProvider: true };
}

/** A API só liga o Google quando a conta do Neon está configurada (#376). */
export function readGoogleAuthCapability(body: unknown): boolean {
  return Boolean(
    body && typeof body === 'object' && (body as { google?: unknown }).google === true,
  );
}

let googleCapability: Promise<boolean> | null = null;

export function loadGoogleAuthCapability(): Promise<boolean> {
  googleCapability ??= apiFetch('/api/auth/capabilities')
    .then(async (response) =>
      response.ok ? readGoogleAuthCapability(await response.json().catch(() => null)) : false,
    )
    .catch(() => false);
  return googleCapability;
}

/** Desligado por padrão: enquanto a capacidade não chega, nenhum botão aparece. */
export function useGoogleAuthAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    void loadGoogleAuthCapability().then((enabled) => {
      if (active) setAvailable(enabled);
    });
    return () => {
      active = false;
    };
  }, []);
  return available;
}

/**
 * "Continuar com Google" do login, do cadastro e do convite. O backend continua
 * sendo a autoridade: o botão só inicia o fluxo, nunca libera empresa por si.
 */
export function GoogleAuthButton({
  available,
  callbackURL,
  onError,
  disabled = false,
}: {
  available: boolean;
  callbackURL: string;
  onError?: (message: string) => void;
  disabled?: boolean;
}) {
  const [redirecting, setRedirecting] = useState(false);
  if (!available) return null;

  async function start() {
    if (redirecting) return;
    setRedirecting(true);
    try {
      const response = await apiFetch('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'google', callbackURL }),
      });
      const body = (await response.json().catch(() => null)) as { url?: unknown } | null;
      const url = typeof body?.url === 'string' ? body.url : '';
      if (!response.ok || !url) {
        onError?.('Não foi possível abrir o Google. Tente novamente.');
        setRedirecting(false);
        return;
      }
      window.location.assign(url);
    } catch {
      onError?.('Não foi possível conectar. Tente novamente.');
      setRedirecting(false);
    }
  }

  return (
    <Button
      type="button"
      variant="soft"
      disabled={redirecting || disabled}
      aria-busy={redirecting || undefined}
      onClick={() => void start()}
    >
      {redirecting ? 'Abrindo o Google…' : 'Continuar com Google'}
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
