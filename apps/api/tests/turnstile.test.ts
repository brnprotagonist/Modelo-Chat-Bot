import { describe, expect, it } from 'vitest';
import {
  TURNSTILE_VERIFY_URL,
  createTurnstileVerifier,
  emailRateLimitKey,
  turnstileSecretFromEnv,
} from '../src/auth/turnstile.js';

describe('Turnstile server verification', () => {
  it('posts the secret and token to Cloudflare and accepts only success', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const verifier = createTurnstileVerifier({
      secretKey: 'segredo-turnstile',
      fetchImpl: (async (url, init) => {
        calls.push({ url: String(url), body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }) as typeof fetch,
    });

    await expect(verifier.verify({ token: 'token-123', remoteIp: '203.0.113.1' })).resolves.toBe(
      true,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(TURNSTILE_VERIFY_URL);
    const body = new URLSearchParams(calls[0]!.body);
    expect(body.get('secret')).toBe('segredo-turnstile');
    expect(body.get('response')).toBe('token-123');
    expect(body.get('remoteip')).toBe('203.0.113.1');
  });

  it('refuses a token when Cloudflare says no, the call fails or the token is empty', async () => {
    const denied = createTurnstileVerifier({
      secretKey: 'segredo',
      fetchImpl: (async () => new Response('{"success":false}', { status: 200 })) as typeof fetch,
    });
    await expect(denied.verify({ token: 'x', remoteIp: '' })).resolves.toBe(false);

    const failed = createTurnstileVerifier({
      secretKey: 'segredo',
      fetchImpl: (async () => new Response('', { status: 500 })) as typeof fetch,
    });
    await expect(failed.verify({ token: 'x', remoteIp: '' })).resolves.toBe(false);

    const offline = createTurnstileVerifier({
      secretKey: 'segredo',
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as typeof fetch,
    });
    await expect(offline.verify({ token: 'x', remoteIp: '' })).resolves.toBe(false);
    await expect(offline.verify({ token: '', remoteIp: '' })).resolves.toBe(false);
  });

  it('reads the secret from the environment and hashes e-mails with HMAC', () => {
    expect(turnstileSecretFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
    expect(turnstileSecretFromEnv({ TURNSTILE_SECRET_KEY: '  ' } as NodeJS.ProcessEnv)).toBeNull();
    expect(turnstileSecretFromEnv({ TURNSTILE_SECRET_KEY: ' abc ' } as NodeJS.ProcessEnv)).toBe(
      'abc',
    );

    const first = emailRateLimitKey('Daniel@Example.test', 'segredo');
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(first).toBe(emailRateLimitKey(' daniel@example.test ', 'segredo'));
    expect(first).not.toBe(emailRateLimitKey('daniel@example.test', 'outro-segredo'));
    expect(first).not.toContain('daniel');
  });
});
