import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

type FakeUser = {
  subject: string;
  email: string;
  name: string;
  emailVerified?: boolean;
};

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
  { subject: 'auth-simulator-owner', email: 'sim-owner@example.test', name: 'Sim Owner' },
  { subject: 'auth-simulator-member', email: 'sim-member@example.test', name: 'Sim Member' },
  { subject: 'auth-daniel', email: 'daniel@example.test', name: 'Daniel Prado' },
  { subject: 'auth-platform-admin', email: 'platform@example.test', name: 'Pulso Platform' },
  { subject: 'auth-platform-owner-a', email: 'owner-a@example.test', name: 'Owner A' },
  { subject: 'auth-platform-owner-b', email: 'owner-b@example.test', name: 'Owner B' },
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

function cookieSessionToken(cookie: string | undefined): string | null {
  const match = cookie?.match(/(?:^|;\s*)__Secure-neon-auth\.session_token=([^;]*)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function fakeNeonSessionCookie(subject: string): string {
  return `__Secure-neon-auth.session_token=${sessionToken(subject)}`;
}

export type FakeNeonAuthOptions = {
  /** Espelha o "Verify at Sign-up" obrigatório do Neon Auth. */
  requireEmailVerification?: boolean;
  /** Espelha o interruptor "Revoke sessions on password reset" do Neon Console. */
  revokeSessionsOnPasswordReset?: boolean;
};

export async function startFakeNeonAuth(
  port = 0,
  options: FakeNeonAuthOptions = {},
): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
  /** Código OTP vigente de um e-mail; os testes de API vivem no mesmo processo do fake. */
  verificationCode: (email: string) => string | undefined;
}> {
  // As contas semeadas espelham o estado real: todo mundo já confirmou, menos quem diz o contrário.
  const users = fakeUsers.map((user) => ({ ...user, emailVerified: user.emailVerified ?? true }));
  let requireEmailVerification = options.requireEmailVerification ?? false;
  let revokeSessionsOnPasswordReset = options.revokeSessionsOnPasswordReset ?? false;
  const passwords = new Map(users.map((user) => [user.email, 'segredo-teste']));
  let otpSequence = 0;
  let sessionSequence = 0;
  // Cada login tem o próprio token; o reset por OTP encerra todos os tokens do usuário.
  const sessions = new Map<string, FakeUser>(
    users.map((user) => [sessionToken(user.subject), user] as const),
  );
  const sessionUser = (cookie: string | undefined): FakeUser | null => {
    const token = cookieSessionToken(cookie);
    return (token && sessions.get(token)) || null;
  };
  const issueSession = (user: FakeUser) => {
    let token = sessionToken(user.subject);
    while (sessions.has(token)) token = `${sessionToken(user.subject)}-${++sessionSequence}`;
    sessions.set(token, user);
    return token;
  };
  const sessionCookie = (token: string) =>
    `__Secure-neon-auth.session_token=${token}; Path=/; HttpOnly; Secure; SameSite=Strict`;
  const otps = new Map<
    string,
    { email: string; type: string; code: string; attempts: number; sends: number }
  >();
  const otpKey = (email: string, type: string) => `${email}:${type}`;
  const issueOtp = (email: string, type: string, sends: number) => {
    otpSequence += 1;
    const record = {
      email,
      type,
      code: String(100000 + (otpSequence % 900000)),
      attempts: 0,
      sends,
    };
    otps.set(otpKey(email, type), record);
    return record.code;
  };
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
      issueOtp(email, 'email-verification', 1);
      response.setHeader('set-cookie', sessionCookie(issueSession(user)));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({ user: { id: user.subject, email: user.email, name: user.name } }),
      );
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
      if (requireEmailVerification && user.emailVerified !== true) {
        // Mesmo status e código que o Better Auth devolve com requireEmailVerification.
        response.writeHead(403, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' }));
        return;
      }
      response.setHeader('set-cookie', sessionCookie(issueSession(user)));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    if (path === '/sign-out' && request.method === 'POST') {
      const token = cookieSessionToken(request.headers.cookie);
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
        issueOtp(email, type, (otps.get(otpKey(email, type))?.sends ?? 0) + 1);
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
      const currentToken = cookieSessionToken(request.headers.cookie);
      if (currentToken && sessions.has(currentToken)) {
        response.setHeader('set-cookie', sessionCookie(currentToken));
      }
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
      if (revokeSessionsOnPasswordReset) {
        for (const [token, owner] of sessions) {
          if (owner.subject === user.subject) sessions.delete(token);
        }
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: true }));
      return;
    }

    if (path === '/__e2e/auth-config' && request.method === 'POST') {
      const parsed = JSON.parse(body) as {
        requireEmailVerification?: unknown;
        revokeSessionsOnPasswordReset?: unknown;
      };
      if (typeof parsed.requireEmailVerification === 'boolean')
        requireEmailVerification = parsed.requireEmailVerification;
      if (typeof parsed.revokeSessionsOnPasswordReset === 'boolean')
        revokeSessionsOnPasswordReset = parsed.revokeSessionsOnPasswordReset;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ requireEmailVerification, revokeSessionsOnPasswordReset }));
      return;
    }

    if (path === '/__e2e/email-verification' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email?: string; verified?: unknown };
      const email = parsed.email?.trim().toLowerCase() ?? '';
      const user = users.find((candidate) => candidate.email === email);
      if (!user) {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'user_not_found' }));
        return;
      }
      user.emailVerified = parsed.verified === true;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ email, verified: user.emailVerified }));
      return;
    }

    if (path === '/__e2e/email-otp' && request.method === 'GET') {
      const email = url.searchParams.get('email')?.trim().toLowerCase() ?? '';
      const type = url.searchParams.get('type') ?? 'email-verification';
      const otp = otps.get(otpKey(email, type));
      const user = users.find((candidate) => candidate.email === email);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          email,
          type,
          code: otp?.code ?? null,
          attempts: otp?.attempts ?? 0,
          sends: otp?.sends ?? 0,
          verified: user?.emailVerified === true,
        }),
      );
      return;
    }

    if (path === '/__e2e/email-otp/expire' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email?: string; type?: string };
      const email = parsed.email?.trim().toLowerCase() ?? '';
      otps.delete(otpKey(email, parsed.type ?? 'email-verification'));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ email, expired: true }));
      return;
    }

    if (path === '/get-session' && request.method === 'GET') {
      const user = sessionUser(request.headers.cookie);
      if (!user) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'unauthenticated' }));
        return;
      }
      const now = new Date().toISOString();
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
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
        }),
      );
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
  };
}
