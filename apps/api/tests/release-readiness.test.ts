import { readFile } from 'node:fs/promises';
import { buildApp } from '../src/app.js';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

const inertEnvironment = {
  NODE_ENV: 'production',
  PORT: '3001',
  DATABASE_URL: 'postgresql://localhost/pulso_controlled',
  NEON_AUTH_BASE_URL: 'https://auth.example.test',
  NEON_AUTH_COOKIE_SECRET: 'controlled-environment-cookie-secret-32-bytes',
  WEB_ORIGIN: 'https://panel.example.test',
  META_APP_SECRET: 'placeholder-not-a-real-secret',
  META_WEBHOOK_VERIFY_TOKEN: 'placeholder-not-a-real-token',
};

describe('controlled environment release contract', () => {
  it('keeps the sales worker paused unless an operator explicitly enables it', () => {
    const env = parseEnv(inertEnvironment);
    expect(env.SALES_WORKER_ENABLED).toBe(false);
    expect(env.AUTH_COOKIE_SAME_SITE).toBe('strict');
    expect(env.HOST).toBe('0.0.0.0');
  });

  it('keeps the database pool small by default and lets the operator tune it', () => {
    expect(parseEnv(inertEnvironment)).toMatchObject({
      DATABASE_POOL_MAX: 5,
      DATABASE_POOL_IDLE_TIMEOUT_MS: 240_000,
    });
    expect(
      parseEnv({
        ...inertEnvironment,
        DATABASE_POOL_MAX: '8',
        DATABASE_POOL_IDLE_TIMEOUT_MS: '60000',
      }),
    ).toMatchObject({ DATABASE_POOL_MAX: 8, DATABASE_POOL_IDLE_TIMEOUT_MS: 60_000 });
    expect(() => parseEnv({ ...inertEnvironment, DATABASE_POOL_MAX: '0' })).toThrow();
  });

  it('accepts only http(s) additional web origins (others would become origin "null")', () => {
    expect(
      parseEnv({
        ...inertEnvironment,
        ADDITIONAL_WEB_ORIGINS: 'https://pulsoadm.dashblock.fun, http://127.0.0.1:5173',
      }).ADDITIONAL_WEB_ORIGINS,
    ).toEqual(['https://pulsoadm.dashblock.fun', 'http://127.0.0.1:5173']);
    expect(() =>
      parseEnv({ ...inertEnvironment, ADDITIONAL_WEB_ORIGINS: 'ftp://example.test' }),
    ).toThrow();
    expect(() =>
      parseEnv({ ...inertEnvironment, ADDITIONAL_WEB_ORIGINS: 'file:///etc/passwd' }),
    ).toThrow();
  });

  it('keeps liveness independent from providers and makes readiness database-aware with correlation', async () => {
    const app = await buildApp({
      databaseUrl: 'postgresql://invalid:invalid@127.0.0.1:1/unavailable',
      neonAuthBaseUrl: 'https://auth.example.test',
      authCookieSecret: 'controlled-environment-cookie-secret-32-bytes',
      webOrigin: 'https://panel.example.test',
      metaAppSecret: 'placeholder-not-a-real-secret',
      metaWebhookVerifyToken: 'placeholder-not-a-real-token',
    });
    const health = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-correlation-id': 'controlled-health-check' },
    });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });
    expect(health.headers['x-correlation-id']).toBe('controlled-health-check');

    const readiness = await app.inject({
      method: 'GET',
      url: '/readiness',
      headers: { 'x-correlation-id': 'controlled-readiness-check' },
    });
    expect(readiness.statusCode).toBe(503);
    expect(readiness.json()).toEqual({ status: 'not-ready', database: 'error' });
    expect(readiness.headers['x-correlation-id']).toBe('controlled-readiness-check');
    await app.close();
  });

  it('exposes explicit start, release and backup-restore commands for controlled operations', async () => {
    const root = new URL('../../../', import.meta.url);
    const rootPackage = JSON.parse(await readFile(new URL('package.json', root), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const apiPackage = JSON.parse(
      await readFile(new URL('apps/api/package.json', root), 'utf8'),
    ) as {
      scripts: Record<string, string>;
    };

    expect(rootPackage.scripts['release:migrate-and-check']).toBe(
      'tsx scripts/release-migrate-and-check.ts',
    );
    expect(rootPackage.scripts['backup:restore:drill']).toBe('tsx scripts/backup-restore-drill.ts');
    expect(rootPackage.scripts['onboarding:check']).toBe(
      'tsx scripts/provider-onboarding-check.ts',
    );
    expect(apiPackage.scripts.start).toBe('tsx ../../scripts/start-production.ts');
    expect(apiPackage.scripts['start:server']).toBe('tsx src/server.ts');
    expect(rootPackage.scripts['start:production']).toBe('tsx scripts/start-production.ts');
  });

  it('versions OCI dashblock production runtime without embedding secrets', async () => {
    const root = new URL('../../../', import.meta.url);
    const apiService = await readFile(new URL('ops/systemd/pulso-api.service', root), 'utf8');
    const panelService = await readFile(new URL('ops/systemd/pulso-panel.service', root), 'utf8');
    const tunnelService = await readFile(
      new URL('ops/systemd/pulso-dashblock-tunnel.service', root),
      'utf8',
    );
    const tunnelConfig = await readFile(
      new URL('ops/cloudflared/pulso-dashblock.yml', root),
      'utf8',
    );
    const zapTunnelService = await readFile(
      new URL('ops/systemd/pulso-zap-tunnel.service', root),
      'utf8',
    );
    const zapConfig = await readFile(new URL('ops/cloudflared/pulso-zap.yml', root), 'utf8');

    expect(apiService).toContain('User=pulso-api');
    expect(apiService).toContain('/opt/pulso/current');
    expect(apiService).toContain('NoNewPrivileges=true');
    expect(apiService).toContain('EnvironmentFile=/etc/pulso/runtime.env');
    expect(panelService).toContain('User=pulso-panel');
    expect(panelService).toContain('Environment=PORT=4173');
    expect(panelService).toContain('static-server.mjs');
    expect(panelService).not.toContain('vite preview');
    // API relativa à mesma origem: um build serve o host antigo na raiz e o
    // pulsozap.online em /painel, sem apontar o navegador para um host fixo.
    expect(panelService).toMatch(/Environment=VITE_API_BASE_URL=\r?\n/);
    expect(panelService).not.toContain('VITE_API_BASE_URL=https://pulsoadm.dashblock.fun');
    expect(panelService).toContain('LANDING_DIST=/opt/pulso/current/landing');
    expect(tunnelService).toContain('/home/ubuntu/.local/bin/cloudflared');
    expect(tunnelService).toContain('/home/ubuntu/.cloudflared/pulso-dashblock.yml');
    expect(tunnelConfig).toContain('pulso-api.dashblock.fun');
    expect(tunnelConfig).toContain('pulsoadm.dashblock.fun');
    // Domínio novo por caminho, num túnel próprio (outra conta Cloudflare);
    // o túnel antigo continua só com os hostnames antigos.
    expect(tunnelConfig).not.toContain('pulsozap.online');
    expect(zapTunnelService).toContain('/home/ubuntu/.cloudflared/pulso-zap.yml');
    expect(zapConfig).toContain('credentials-file: /home/ubuntu/.cloudflared/pulso-zap.json');
    expect(zapConfig).toContain('hostname: pulsozap.online');
    expect(zapConfig).toContain('path: ^/api/.*');
    expect(zapConfig).toContain('path: ^/webhooks/.*');
    expect(zapConfig).toContain('path: ^/(health|readiness)$');
    expect(zapConfig).toContain('service: http://127.0.0.1:4173');
    expect(zapConfig.trimEnd().endsWith('- service: http_status:404')).toBe(true);
    // www não serve API/webhook: uma regra só para o servidor estático, que
    // responde 301 para o domínio sem www.
    expect(zapConfig.match(/hostname: www\.pulsozap\.online/g)).toHaveLength(1);
    expect(zapConfig).toMatch(
      /- hostname: www\.pulsozap\.online\s*\n\s*service: http:\/\/127\.0\.0\.1:4173/,
    );
    expect(tunnelConfig).not.toContain('pulsoadm.pages.dev');
    expect(tunnelConfig).not.toContain('oci-mcp.araujo.pro');
    expect(tunnelConfig).not.toContain('pulso-api.araujo.pro');
    const operationalFiles = apiService + panelService + tunnelService + tunnelConfig;
    expect(operationalFiles).not.toContain('OAUTH_ACCESS_SECRET=');
    expect(operationalFiles).not.toContain('META_APP_SECRET=');
    expect(operationalFiles).not.toContain('AI_GATEWAY_API_KEY=');
    expect(operationalFiles).not.toContain('DATABASE_URL=');
  });

  it('publish-release só exige o domínio novo com o marcador, e nunca no rollback', async () => {
    const root = new URL('../../../', import.meta.url);
    const publishRelease = await readFile(new URL('scripts/publish-release.py', root), 'utf8');
    const publishAudit = await readFile(new URL('scripts/publish-audit.py', root), 'utf8');

    expect(publishRelease).toContain("NEW_DOMAIN_MARKER = CONFIG / 'new-domain-live'");
    // Corte e verify usam o padrão (marcador decide); os dois ramos de
    // rollback passam False explicitamente.
    expect(publishRelease).toContain('result = verify_live()');
    expect(publishRelease.match(/verify_live\(check_new_domain=False\)/g)).toHaveLength(2);
    expect(publishAudit).toContain('verify_live(require_backup=False,check_new_domain=False)');
    // Hosts antigos continuam conferidos sempre, com as mesmas URLs.
    for (const url of [
      'https://pulso-api.dashblock.fun/health',
      'https://pulso-api.dashblock.fun/readiness',
      'https://pulsoadm.dashblock.fun/api/me',
      'https://pulsoadm.dashblock.fun/',
    ]) {
      expect(publishRelease).toContain(url);
    }
    for (const url of [
      'https://pulsozap.online/health',
      'https://pulsozap.online/readiness',
      'https://pulsozap.online/api/me',
      'https://pulsozap.online/painel/',
    ]) {
      expect(publishRelease).toContain(url);
    }
    expect(publishRelease).toContain("'newDomainChecked': check_new");
  });

  it('uses generic object storage variables in onboarding and sample configuration', async () => {
    const root = new URL('../../../', import.meta.url);
    const onboarding = await readFile(
      new URL('scripts/provider-onboarding-check.ts', root),
      'utf8',
    );
    const envExample = await readFile(new URL('.env.example', root), 'utf8');

    for (const name of [
      'OBJECT_STORAGE_ACCESS_KEY_ID',
      'OBJECT_STORAGE_SECRET_ACCESS_KEY',
      'OBJECT_STORAGE_BUCKET',
      'OBJECT_STORAGE_REGION',
      'OBJECT_STORAGE_ENDPOINT',
    ]) {
      expect(onboarding).toContain(`'${name}'`);
      expect(envExample).toContain(`${name}=`);
    }
    expect(`${onboarding}\n${envExample}`).not.toContain('R2_');
  });

  it('versions backend and panel deployment configuration without embedding secrets', async () => {
    const root = new URL('../../../', import.meta.url);
    const railway = await readFile(new URL('.railway/railway.ts', root), 'utf8');
    const startProduction = await readFile(new URL('scripts/start-production.ts', root), 'utf8');
    const wrangler = await readFile(new URL('wrangler.toml', root), 'utf8');
    const viteModule = await import(new URL('apps/web/vite.config.ts', root).href);
    const viteExport = viteModule.default;
    const viteConfig =
      typeof viteExport === 'function'
        ? await viteExport({ command: 'serve', mode: 'test', isPreview: true })
        : await viteExport;
    const apiServer = await readFile(new URL('apps/api/src/server.ts', root), 'utf8');

    expect(railway).toContain("preDeploy: 'pnpm release:migrate-and-check'");
    expect(railway).toContain('cp -R apps/eve-agent/.output/. apps/eve-agent/dist/');
    expect(startProduction).toContain('apps/eve-agent/dist/server/index.mjs');
    expect(startProduction).toContain("process.env.ComSpec ?? 'cmd.exe'");
    expect(startProduction).toContain('pnpm --filter @pulso/api start:server');
    expect(startProduction).not.toContain('shell:');
    expect(startProduction).not.toContain("['--filter', '@pulso/eve-agent', 'build']");
    expect(railway).toContain("start: 'pnpm start:production'");
    expect(railway).toContain("'/apps/eve-agent/**'");
    expect(railway).toContain('SALES_AGENT_RUNTIME: preserve()');
    expect(railway).toContain('ALLOW_AGENTIC_SALES_RUNTIME: preserve()');
    expect(railway).toContain('EVE_AGENT_BASIC_PASSWORD: preserve()');
    expect(railway).toContain("healthcheck: '/readiness'");
    expect(railway).not.toContain("service('@pulso/web'");
    expect(wrangler).toContain('pages_build_output_dir = "./apps/web/dist"');
    expect(viteConfig.preview?.allowedHosts).toEqual([
      'pulsoadm.dashblock.fun',
      'pulsozap.online',
      'www.pulsozap.online',
    ]);
    expect(apiServer).toContain('host: env.HOST');
    expect(`${railway}\n${wrangler}`).not.toMatch(
      /(api[_-]?key|access[_-]?token|app[_-]?secret|cookie[_-]?secret)\s*[=:]\s*["'][^"']+/i,
    );
  });
});
