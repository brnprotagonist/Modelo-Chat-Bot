import { createServer, type Server } from 'node:http';

export async function startFakeNeonAuth(port = 0): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  let activeEmail = 'daniel@example.test';
  const server: Server = createServer(async (request, response) => {
    if (request.url === '/health') {
      response.writeHead(200).end('ok');
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString('utf8');

    if (request.url === '/sign-in/email' && request.method === 'POST') {
      const parsed = JSON.parse(body) as { email: string; password: string };
      if (parsed.password !== 'segredo-teste') {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'invalid credentials' }));
        return;
      }
      activeEmail = parsed.email;
      response.setHeader(
        'set-cookie',
        '__Secure-neon-auth.session_token=session-token; Path=/; HttpOnly; Secure; SameSite=Strict',
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    if (request.url === '/get-session' && request.method === 'GET') {
      if (!request.headers.cookie?.includes('__Secure-neon-auth.session_token=session-token')) {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'unauthenticated' }));
        return;
      }
      const subject =
        activeEmail === 'daniel@example.test'
          ? 'auth-daniel'
          : activeEmail === 'member@example.test'
            ? 'auth-member-ticket50'
            : 'auth-other';
      const now = new Date().toISOString();
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          session: {
            id: 'session-id',
            userId: subject,
            token: 'jwt-placeholder',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            createdAt: now,
            updatedAt: now,
          },
          user: {
            id: subject,
            name:
              activeEmail === 'daniel@example.test'
                ? 'Daniel Prado'
                : activeEmail === 'member@example.test'
                  ? 'Integrante Teste'
                  : 'Outro Usuário',
            email: activeEmail,
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          },
        }),
      );
      return;
    }

    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not found', path: request.url }));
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
  };
}
