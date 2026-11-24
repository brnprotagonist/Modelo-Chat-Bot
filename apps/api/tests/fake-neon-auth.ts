import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

type FakeUser = {
  subject: string;
  email: string;
  name: string;
  emailVerified?: boolean;
};

/** Conta que só entra pelo Google: não tem senha no provedor (#376). */
const GOOGLE_ONLY_EMAIL = 'google-only@example.test';

const fakeUsers: FakeUser[] = [
  {
    subject: 'auth-profile-352-owner',
    email: 'profile-352-owner@example.test',
    name: 'Owner Perfil',
  },
  {
    subject: 'auth-profile-352-member',
    email: 'profile-352-member@example.test',
    name: 'Membro Perfil',
  },
  { subject: 'crm-owner', email: 'crm-owner@example.test', name: 'CRM Owner' },
  { subject: 'crm-member', email: 'crm-member@example.test', name: 'CRM Member' },
  { subject: 'crm-other', email: 'crm-other@example.test', name: 'CRM Other' },
  { subject: 'alignment-owner', email: 'alignment-owner@example.test', name: 'Alignment Owner' },
  { subject: 'alignment-member', email: 'alignment-member@example.test', name: 'Alignment Member' },
  { subject: 'config-owner', email: 'config-owner@example.test', name: 'Config Owner' },
  { subject: 'config-member', email: 'config-member@example.test', name: 'Config Member' },
  { subject: 'config-other', email: 'config-other@example.test', name: 'Config Other' },
  {
    subject: 'auth-assistant-owner',
    email: 'assistant-owner@example.test',
    name: 'Owner Assistente',
  },
  {
    subject: 'auth-assistant-member',
    email: 'assistant-member@example.test',
    name: 'Membro Assistente',
  },
  {
    subject: 'auth-assistant-other',
    email: 'assistant-other@example.test',
    name: 'Owner Outro Assistente',
  },
  {
    subject: 'auth-assistant-self-service',
    email: 'assistant-self-service@example.test',
    name: 'Owner Cadastro Próprio',
  },
  { subject: 'auth-simulator-owner', email: 'sim-owner@example.test', name: 'Sim Owner' },
  { subject: 'auth-simulator-member', email: 'sim-member@example.test', name: 'Sim Member' },
  { subject: 'auth-daniel', email: 'daniel@example.test', name: 'Daniel Prado' },
  {
    subject: 'auth-rate-limit',
    email: 'rate-limit@example.test',
    name: 'Limite de Tentativas',
  },
  { subject: 'auth-platform-admin', email: 'platform@example.test', name: 'Pulso Platform' },
  { subject: 'auth-platform-owner-a', email: 'owner-a@example.test', name: 'Owner A' },
  { subject: 'auth-platform-owner-b', email: 'owner-b@example.test', name: 'Owner B' },
  {
    subject: 'auth-whatsapp-failure-owner-a',
    email: 'failure-owner-a@example.test',
    name: 'Owner Falha A',
  },
  {
    subject: 'auth-whatsapp-failure-owner-b',
    email: 'failure-owner-b@example.test',
    name: 'Owner Falha B',
  },
  {
    subject: 'auth-whatsapp-failure-member-a',
    email: 'failure-member-a@example.test',
    name: 'Membro Falha A',
  },
  { subject: 'auth-platform-e2e', email: 'platform-e2e@example.test', name: 'Admin Pulso' },
  { subject: 'auth-e2e-owner', email: 'daniel-e2e@example.test', name: 'Daniel Prado' },
  {
    subject: 'auth-member-ticket50',
    email: 'member@example.test',
    name: 'Integrante Teste',
  },
  {
    subject: 'auth-quote-owner',
    email: 'quote-owner@example.test',
    name: 'Owner Orçamentos',
  },
  {
    subject: 'auth-quote-member',
    email: 'quote-member@example.test',
    name: 'Membro Orçamentos',
  },
  { subject: 'auth-other', email: 'other@example.test', name: 'Outro Usuário' },
  { subject: 'auth-setup-owner', email: 'setup-owner@example.test', name: 'Dona Cadastro' },
  { subject: 'auth-setup-member', email: 'setup-member@example.test', name: 'Membro Cadastro' },
  {
    subject: 'auth-setup-unverified',
    email: 'setup-unverified@example.test',
    name: 'Sem Confirmar',
    emailVerified: false,
  },
  {
    subject: 'auth-login-unverified',
    email: 'login-unverified@example.test',
    name: 'Login Sem Confirmar',
    emailVerified: false,
  },
  {
    subject: 'auth-invite-unverified',
    email: 'invite-unverified@example.test',
    name: 'Convite Sem Confirmar',
    emailVerified: false,
  },
  {
    subject: 'auth-notify-owner',
    email: 'notify-owner@example.test',
    name: 'Owner Notificações',
  },
  { subject: 'auth-media-owner', email: 'media-owner@example.test', name: 'Owner Media' },
  { subject: 'auth-media-other', email: 'media-other@example.test', name: 'Owner Outro Media' },
  { subject: 'auth-opp-owner', email: 'opp-owner@example.test', name: 'Owner Oportunidades' },
  { subject: 'auth-opp-member', email: 'opp-member@example.test', name: 'Membro Oportunidades' },
  { subject: 'auth-opp-other', email: 'opp-other@example.test', name: 'Owner Outro Tenant' },
  { subject: 'auth-team-owner', email: 'team-owner@example.test', name: 'Owner Equipe' },
  { subject: 'auth-team-member', email: 'team-member@example.test', name: 'Membro Equipe' },
  { subject: 'auth-team-helper', email: 'team-helper@example.test', name: 'Ajudante Equipe' },
  { subject: 'auth-team-cross', email: 'team-cross@example.test', name: 'Owner Outro Equipe' },
  {
    subject: 'auth-payments-owner',
    email: 'payments-owner@example.test',
    name: 'Owner Pagamentos',
  },
  {
    subject: 'auth-payments-member',
    email: 'payments-member@example.test',
    name: 'Membro Pagamentos',
  },
  {
    subject: 'auth-payments-cross',
    email: 'payments-cross@example.test',
    name: 'Owner Outro Pagamentos',
  },
  { subject: 'auth-privacy-owner', email: 'privacy-owner@example.test', name: 'Owner Privacidade' },
  {
    subject: 'auth-privacy-member',
    email: 'privacy-member@example.test',
    name: 'Membro Privacidade',
  },
  {
    subject: 'auth-privacy-other',
    email: 'privacy-other@example.test',
    name: 'Owner Outro Privacidade',
  },
  { subject: 'auth-e2e-team-member', email: 'e2e-team-member@example.test', name: 'Membro E2E' },
  {
    subject: 'auth-google-only',
    email: GOOGLE_ONLY_EMAIL,
    name: 'Conta Só Google',
  },
  {
    subject: 'auth-google-link',
    email: 'google-link@example.test',
    name: 'Conta de Senha Vinculada',
  },
  { subject: 'auth-metrics-owner', email: 'metrics-owner@example.test', name: 'Owner Métricas' },
  {
    subject: 'auth-metrics-other',
    email: 'metrics-other@example.test',
    name: 'Owner Outro Métricas',
  },
];

function sessionToken(subject: string) {
  return `session-token-${subject}`;
}

function cookieToken(cookie: string | undefined): string | null {
  if (!cookie) return null;
  const match = cookie.match(/__Secure-neon-auth\.session_token=([^;]+)/);
  return match?.[1] ?? null;
}

const SESSION_CHALLENGE_COOKIE = '__Secure-neon-auth.session_challenge';
const SESSION_TOKEN_COOKIE = '__Secure-neon-auth.session_token';

function cookieValue(cookie: string | undefined, name: string): string | null {
  if (!cookie) return null;
  for (const item of cookie.split(';')) {
    const [key, ...rest] = item.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

/**
 * Identidade que o "Google" devolve no próximo consentimento. O e2e escolhe a
 * conta por `POST /__e2e/google-account`; `link: false` simula o Neon recusando
 * vincular um e-mail que já tem conta de senha.
 */
type FakeGoogleIdentity = {
  email: string;
  name?: string;
  subject?: string;
  link?: boolean;
};

type FakeGoogleFlow = {
  verifier: string;
  challenge: string;
  callbackURL: string;
  subject: string | null;
};

/**
 * Sessões são tokens opacos, como no Neon; o reset de senha apaga todos os tokens
 * do usuário, então o cookie que já estava aberto em outro navegador deixa de valer.
 * O token determinístico continua aceito para testes de API que forjam o cookie.
 */
function userFromCookie(
  cookie: string | undefined,
  users: FakeUser[] = fakeUsers,
  sessions?: Map<string, string>,
  revokedLegacy?: Set<string>,
): FakeUser | null {
  const token = cookieToken(cookie);
  if (!token) return null;
  const subject = sessions?.get(token);
  if (subject) return users.find((user) => user.subject === subject) ?? null;
  for (const user of users) {
    if (token === sessionToken(user.subject) && !revokedLegacy?.has(user.subject)) return user;
  }
  return null;
}

export function fakeNeonSessionCookie(subject: string): string {
  return `__Secure-neon-auth.session_token=${sessionToken(subject)}`;
}

export async function startFakeNeonAuth(port = 0): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
  /** Código OTP vigente de um e-mail; os testes de API vivem no mesmo processo do fake. */
  verificationCode: (email: string) => string | undefined;
  /** Código de redefinir senha (`forget-password`). */
  resetCode: (email: string) => string | undefined;
}> {
  const users = [...fakeUsers];
  const passwords = new Map(
    users
      .filter((user) => user.email !== GOOGLE_ONLY_EMAIL)
      .map((user) => [user.email, 'segredo-teste']),
  );
  const sessions = new Map<string, string>();
  const revokedLegacy = new Set<string>();
  // Provedores por usuário, como `/list-accounts` do Neon Auth devolve.
  const linkedProviders = new Map<string, Set<string>>();
  // A conta só Google já existe no provedor com esse vínculo.
  linkedProviders.set('auth-google-only', new Set(['google']));
  const googleFlows = new Map<string, FakeGoogleFlow>();
  const googleStates = new Map<string, string>();
  let googleIdentity: FakeGoogleIdentity = {
    email: 'google-new@example.test',
    name: 'Conta Google Nova',
  };
  let otpSequence = 0;
  const otps = new Map<string, { code: string; attempts: number; sends: number }>();
  const otpKey = (email: string, type: string) => `${type}:${email}`;
  const issueOtp = (email: string, sends: number, type = 'email-verification') => {
    otpSequence += 1;
    const record = { code: String(100000 + (otpSequence % 900000)), attempts: 0, sends };
    otps.set(otpKey(email, type), record);
    return record.code;
  };
  const newSessionToken = (subject: string) => {
    const token = `${sessionToken(subject)}-${randomUUID()}`;
    sessions.set(token, subject);
    return token;
  };
  const revokeSessions = (subject: string) => {
    for (const [token, owner] of sessions) {
      if (owner === subject) sessions.delete(token);
    }
    // Um cookie determinístico forjado antes do reset também deixa de valer.
    revokedLegacy.add(subject);
  };
  const providersFor = (user: FakeUser) => {
    const providers = new Set<string>(linkedProviders.get(user.subject) ?? []);
    if (passwords.has(user.email)) providers.add('credential');
    return providers;
  };
  const sessionPayload = (user: FakeUser) => {
    const now = new Date().toISOString();
    return {
      session: {
        id: `session-${user.subject}`,
        userId: user.subject,
        token: 'jwt-placeholder',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        createdAt: now,
        updatedAt: now,
      },
      user: {
        id: user.subject,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified ?? true,
        createdAt: now,
        updatedAt: now,
      },
    };
  };
  const redirectToCallback = (callbackURL: string, params: Record<string, string>): string => {
    const redirect = new URL(callbackURL, 'http://localhost');
    for (const [key, value] of Object.entries(params)) redirect.searchParams.set(key, value);
    return redirect.toString();
  };
  const sessionCookie = (subject: string) =>
    `${SESSION_TOKEN_COOKIE}=${newSessionToken(subject)}; Path=/; HttpOnly; Secure; SameSite=Strict`;
  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (path === '/health') {
      response.writeHead(200).end('ok');
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString('utf8');

    if (path === '/sign-in/social' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { provider?: string; callbackURL?: string };
      if (parsed.provider !== 'google') {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'PROVIDER_NOT_FOUND' }));
        return;
      }
      const callbackURL = parsed.callbackURL?.trim();
      if (!callbackURL) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'INVALID_CALLBACK_URL' }));
        return;
      }
      const verifier = randomUUID();
      const challenge = randomUUID();
      const state = randomUUID();
      googleFlows.set(verifier, { verifier, challenge, callbackURL, subject: null });
      googleStates.set(state, verifier);
      // O proxy do Neon repassa este cookie para o domínio da API; o retorno do
      // Google só troca o verificador por sessão quando o desafio continua vivo.
      response.setHeader(
        'set-cookie',
        `${SESSION_CHALLENGE_COOKIE}=${challenge}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          url: `http://${request.headers.host}/__e2e/google/authorize?state=${state}`,
          redirect: true,
        }),
      );
      return;
    }

    if (path === '/__e2e/google-account' && request.method === 'POST') {
      const parsed = JSON.parse(body) as FakeGoogleIdentity;
      if (!parsed.email?.trim()) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'email is required' }));
        return;
      }
      googleIdentity = {
        email: parsed.email.trim().toLowerCase(),
        ...(parsed.name ? { name: parsed.name } : {}),
        ...(parsed.subject ? { subject: parsed.subject } : {}),
        link: parsed.link !== false,
      };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: true }));
      return;
    }

    if (path === '/__e2e/google/authorize' && request.method === 'GET') {
      // Consentimento do Google: escolhe a conta configurada pelo teste e volta
      // ao callbackURL com o verificador do Neon. Nenhuma conta nova herda
      // empresa: quem resolve tenant é o backend da Pulso, pelo e-mail/subject.
      const state = url.searchParams.get('state') ?? '';
      const verifier = googleStates.get(state);
      const flow = verifier ? googleFlows.get(verifier) : undefined;
      googleStates.delete(state);
      if (!flow) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'unknown oauth state' }));
        return;
      }
      if (googleIdentity.link === false) {
        googleFlows.delete(flow.verifier);
        response.writeHead(302, {
          location: redirectToCallback(flow.callbackURL, { error: 'account_not_linked' }),
        });
        response.end();
        return;
      }
      const email = googleIdentity.email;
      let user = users.find((candidate) => candidate.email === email);
      if (!user) {
        user = {
          subject: googleIdentity.subject ?? `auth-google-${randomUUID()}`,
          email,
          name: googleIdentity.name?.trim() || 'Conta Google',
          emailVerified: true,
        };
        users.push(user);
      }
      const providers = linkedProviders.get(user.subject) ?? new Set<string>();
      providers.add('google');
      linkedProviders.set(user.subject, providers);
      flow.subject = user.subject;
      response.writeHead(302, {
        location: redirectToCallback(flow.callbackURL, {
          neon_auth_session_verifier: flow.verifier,
        }),
      });
      response.end();
      return;
    }

    if (path === '/list-accounts' && request.method === 'GET') {
      const user = userFromCookie(request.headers.cookie, users, sessions, revokedLegacy);
      if (!user) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'UNAUTHORIZED' }));
        return;
      }
      const now = new Date().toISOString();
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify(
          [...providersFor(user)].map((providerId) => ({
            id: `${user.subject}-${providerId}`,
            providerId,
            accountId: `${providerId}-${user.subject}`,
            userId: user.subject,
            createdAt: now,
            updatedAt: now,
            scopes: [],
          })),
        ),
      );
      return;
    }

    if (path === '/sign-up/email' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email: string; password: string; name: string };
      const email = parsed.email.trim().toLowerCase();
      if (users.some((candidate) => candidate.email.toLowerCase() === email)) {
        response.writeHead(409, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'account already exists' }));
        return;
      }
      if (!parsed.password || !parsed.name?.trim()) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'invalid signup' }));
        return;
      }
      const user = {
        // O fake pode sobreviver a recarregamentos do banco; um id único por cadastro
        // evita que uma conta nova herde a empresa de um teste anterior.
        subject: `auth-signup-${randomUUID()}`,
        email,
        name: parsed.name.trim(),
        emailVerified: false,
      };
      users.push(user);
      passwords.set(email, parsed.password);
      issueOtp(email, 1);
      response.setHeader(
        'set-cookie',
        `__Secure-neon-auth.session_token=${newSessionToken(user.subject)}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({ user: { id: user.subject, email: user.email, name: user.name } }),
      );
      return;
    }

    if (path === '/email-otp/reset-password' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email?: string; otp?: string; password?: string };
      const email = parsed.email?.trim().toLowerCase() ?? '';
      const user = users.find((candidate) => candidate.email === email);
      const otp = otps.get(otpKey(email, 'forget-password'));
      if (!user || !otp) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'INVALID_OTP' }));
        return;
      }
      if (otp.code !== parsed.otp) {
        otp.attempts += 1;
        const exhausted = otp.attempts > 5;
        response.writeHead(exhausted ? 403 : 400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: exhausted ? 'TOO_MANY_ATTEMPTS' : 'INVALID_OTP' }));
        return;
      }
      if (!parsed.password || parsed.password.length < 8) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'PASSWORD_TOO_SHORT' }));
        return;
      }
      passwords.set(email, parsed.password);
      otps.delete(otpKey(email, 'forget-password'));
      // O Neon faz o mesmo quando "Revoke sessions on password reset" está ligado.
      revokeSessions(user.subject);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: true }));
      return;
    }

    if (path === '/update-user' && request.method === 'POST') {
      const user = userFromCookie(request.headers.cookie, users, sessions, revokedLegacy);
      if (!user) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'UNAUTHORIZED' }));
        return;
      }
      const parsed = JSON.parse(body) as { name?: string };
      const name = parsed.name?.trim() ?? '';
      if (!name) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'INVALID_NAME' }));
        return;
      }
      user.name = name;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({ status: true, user: { id: user.subject, name, email: user.email } }),
      );
      return;
    }

    if (path === '/change-password' && request.method === 'POST') {
      const user = userFromCookie(request.headers.cookie, users, sessions, revokedLegacy);
      if (!user) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'UNAUTHORIZED' }));
        return;
      }
      const parsed = JSON.parse(body) as {
        currentPassword?: string;
        newPassword?: string;
        revokeOtherSessions?: boolean;
      };
      // A senha atual é conferida aqui, no provedor: a interface não é a autoridade.
      if (passwords.get(user.email) !== parsed.currentPassword) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'INVALID_PASSWORD' }));
        return;
      }
      if (!parsed.newPassword || parsed.newPassword.length < 8) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'PASSWORD_TOO_SHORT' }));
        return;
      }
      passwords.set(user.email, parsed.newPassword);
      if (parsed.revokeOtherSessions !== false) {
        const currentToken = cookieToken(request.headers.cookie);
        for (const [token, owner] of sessions) {
          if (owner === user.subject && token !== currentToken) sessions.delete(token);
        }
        // O cookie determinístico de teste é "outra sessão" quando a atual é real.
        if (currentToken !== sessionToken(user.subject)) revokedLegacy.add(user.subject);
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: true }));
      return;
    }

    if (path === '/sign-in/email' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email: string; password: string };
      const email = parsed.email.trim().toLowerCase();
      const user = users.find((candidate) => candidate.email === email);
      if (passwords.get(email) !== parsed.password || !user) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'invalid credentials' }));
        return;
      }
      // O Neon real recusa a sessão de conta não verificada com 403 EMAIL_NOT_VERIFIED.
      if (user.emailVerified === false) {
        response.writeHead(403, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' }));
        return;
      }
      response.setHeader(
        'set-cookie',
        `__Secure-neon-auth.session_token=${newSessionToken(user.subject)}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    if (path === '/sign-out' && request.method === 'POST') {
      const token = cookieToken(request.headers.cookie);
      if (token) sessions.delete(token);
      response.setHeader(
        'set-cookie',
        '__Secure-neon-auth.session_token=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict',
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ success: true }));
      return;
    }

    if (path === '/email-otp/send-verification-otp' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email?: string; type?: string };
      const email = parsed.email?.trim().toLowerCase() ?? '';
      const type = parsed.type ?? 'email-verification';
      if (users.some((candidate) => candidate.email === email)) {
        issueOtp(email, (otps.get(otpKey(email, type))?.sends ?? 0) + 1, type);
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ success: true }));
      return;
    }

    if (path === '/email-otp/verify-email' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email?: string; otp?: string };
      const email = parsed.email?.trim().toLowerCase() ?? '';
      const user = users.find((candidate) => candidate.email === email);
      const otp = otps.get(otpKey(email, 'email-verification'));
      if (!user || !otp) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'INVALID_OTP' }));
        return;
      }
      if (otp.code !== parsed.otp) {
        otp.attempts += 1;
        const exhausted = otp.attempts > 5;
        response.writeHead(exhausted ? 403 : 400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: exhausted ? 'TOO_MANY_ATTEMPTS' : 'INVALID_OTP' }));
        return;
      }
      user.emailVerified = true;
      otps.delete(otpKey(email, 'email-verification'));
      // O Neon Auth renova o cookie de sessão ao confirmar; o proxy usa isso para refazer o cache.
      response.setHeader(
        'set-cookie',
        `__Secure-neon-auth.session_token=${newSessionToken(user.subject)}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          status: true,
          token: null,
          user: { id: user.subject, email: user.email, name: user.name, emailVerified: true },
        }),
      );
      return;
    }

    if (path === '/__e2e/email-otp' && request.method === 'GET') {
      const email = url.searchParams.get('email')?.trim().toLowerCase() ?? '';
      const otp = otps.get(otpKey(email, 'email-verification'));
      const reset = otps.get(otpKey(email, 'forget-password'));
      const user = users.find((candidate) => candidate.email === email);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          email,
          code: otp?.code ?? null,
          resetCode: reset?.code ?? null,
          sends: otp?.sends ?? 0,
          verified: user?.emailVerified === true,
        }),
      );
      return;
    }

    if (path === '/get-session' && request.method === 'GET') {
      const verifier = url.searchParams.get('neon_auth_session_verifier');
      if (verifier) {
        // Troca do verificador do OAuth por sessão, como o Neon faz quando o
        // navegador volta do Google para o nosso domínio.
        const flow = googleFlows.get(verifier);
        const challenge = cookieValue(request.headers.cookie, SESSION_CHALLENGE_COOKIE);
        if (!flow || !flow.subject || flow.challenge !== challenge) {
          response.writeHead(401, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ code: 'INVALID_SESSION_VERIFIER' }));
          return;
        }
        const user = users.find((candidate) => candidate.subject === flow.subject);
        googleFlows.delete(verifier);
        if (!user) {
          response.writeHead(401, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ code: 'USER_NOT_FOUND' }));
          return;
        }
        response.setHeader('set-cookie', sessionCookie(user.subject));
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(sessionPayload(user)));
        return;
      }
      const user = userFromCookie(request.headers.cookie, users, sessions, revokedLegacy);
      if (!user) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'unauthenticated' }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(sessionPayload(user)));
      return;
    }

    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not found', path }));
  });

  await new Promise<void>((resolve) => server.listen(port, 'localhost', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake auth did not bind');
  return {
    baseUrl: `http://localhost:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
    verificationCode: (email) =>
      otps.get(otpKey(email.trim().toLowerCase(), 'email-verification'))?.code,
    resetCode: (email) => otps.get(otpKey(email.trim().toLowerCase(), 'forget-password'))?.code,
  };
}
