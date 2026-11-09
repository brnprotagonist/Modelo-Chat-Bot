import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('@pulso/database', async (original) => ({
  ...(await original<typeof import('@pulso/database')>()),
  createDatabase: () => ({ ready: async () => true, close: async () => {} }),
}));
import { buildApp } from '../src/app.js';
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'pulso-backup-ready-'));
  expect(dirname(resolve(directory))).toBe(resolve(tmpdir()));
});
afterAll(async () => {
  expect(dirname(resolve(directory))).toBe(resolve(tmpdir()));
  await rm(directory, { recursive: true, force: true });
});
describe('operational backup readiness', () => {
  it.each(['failed', 'stale', 'missing'] as const)(
    'degrades readiness for %s while liveness remains healthy',
    async (kind) => {
      const file = join(directory, kind + '.json');
      if (kind !== 'missing')
        await writeFile(
          file,
          JSON.stringify({
            version: 1,
            status: kind === 'failed' ? 'failed' : 'ok',
            lastSuccessAt: kind === 'stale' ? '2020-01-01T00:00:00Z' : new Date().toISOString(),
          }),
        );
      const app = await buildApp({
        databaseUrl: 'postgresql://127.0.0.1:1/unused',
        neonAuthBaseUrl: 'https://auth.example.test',
        authCookieSecret: 'controlled-cookie-secret-at-least-32-bytes',
        webOrigin: 'https://panel.example.test',
        metaAppSecret: 'not-a-real-secret',
        metaWebhookVerifyToken: 'not-a-real-token',
        backupStatusFile: file,
      });
      try {
        const health = await app.inject('/health');
        expect(health.statusCode).toBe(200);
        const readiness = await app.inject('/readiness');
        expect(readiness.statusCode).toBe(503);
        expect(readiness.json()).toEqual({ status: 'not-ready', database: 'ok', backup: kind });
        expect(readiness.headers['cache-control']).toBe('no-store');
      } finally {
        await app.close();
      }
    },
  );
  it('accepts a current verified backup', async () => {
    const file = join(directory, 'ok.json');
    await writeFile(
      file,
      JSON.stringify({ version: 1, status: 'ok', lastSuccessAt: new Date().toISOString() }),
    );
    const app = await buildApp({
      databaseUrl: 'postgresql://127.0.0.1:1/unused',
      neonAuthBaseUrl: 'https://auth.example.test',
      authCookieSecret: 'controlled-cookie-secret-at-least-32-bytes',
      webOrigin: 'https://panel.example.test',
      metaAppSecret: 'not-a-real-secret',
      metaWebhookVerifyToken: 'not-a-real-token',
      backupStatusFile: file,
    });
    try {
      const readiness = await app.inject('/readiness');
      expect(readiness.statusCode).toBe(200);
      expect(readiness.json()).toEqual({ status: 'ready', database: 'ok', backup: 'ok' });
    } finally {
      await app.close();
    }
  });
});
