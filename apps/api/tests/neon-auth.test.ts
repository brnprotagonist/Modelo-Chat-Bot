import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { getAuthenticatedUser } from '../src/auth/neon.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

describe('Neon Auth session validation', () => {
  it('checks the session with GET even when the protected application route is POST', async () => {
    const authServer = await startFakeNeonAuth();
    const app = Fastify();
    const authConfig = {
      baseUrl: authServer.baseUrl,
      cookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
    };
    app.post('/protected', async (request, reply) => {
      const user = await getAuthenticatedUser(request, reply, authConfig);
      return user ?? reply.code(401).send({ error: 'unauthenticated' });
    });

    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: { cookie: fakeNeonSessionCookie('auth-daniel') },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      id: 'auth-daniel',
      name: 'Daniel Prado',
      email: 'daniel@example.test',
    });
    await app.close();
    await authServer.close();
  });
});
