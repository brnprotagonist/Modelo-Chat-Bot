import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * A migração de 10/12/2026 deixou o projeto de destino (São Paulo) como
 * produção. O ensaio derruba os schemas e apaga os usuários de neon_auth do
 * destino, então o script precisa exigir os IDs explícitos e recusar a produção
 * antes de qualquer comando destrutivo (#489, revisão final).
 */

const script = fileURLToPath(new URL('../../../scripts/migrate-neon-region.sh', import.meta.url));

function findBash(): string | null {
  const candidates = [
    process.env.BASH,
    'bash',
    'C:/Program Files/Git/bin/bash.exe',
    'C:/Program Files/Git/usr/bin/bash.exe',
    '/bin/bash',
  ].filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

const bash = findBash();
const describeWithBash = bash ? describe : describe.skip;

function run(env: Record<string, string>) {
  return spawnSync(bash!, [script, 'rehearse'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME ?? tmpdir(),
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      ...env,
    },
  });
}

describeWithBash('scripts/migrate-neon-region.sh', () => {
  it('não tem projeto padrão embutido', () => {
    const source = readFileSync(script, 'utf8');
    expect(source).not.toMatch(/tiny-sky-\d+|odd-credit-\d+/);
  });

  it('exige os três IDs explícitos', () => {
    const result = run({ OLD_PROJECT_ID: 'origem', CURRENT_PRODUCTION_PROJECT_ID: 'producao' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/defina NEW_PROJECT_ID/);
  });

  it('recusa origem e destino iguais', () => {
    const result = run({
      OLD_PROJECT_ID: 'projeto-unico',
      NEW_PROJECT_ID: 'projeto-unico',
      CURRENT_PRODUCTION_PROJECT_ID: 'producao',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/origem e destino são o mesmo projeto/);
  });

  it('recusa o projeto de produção atual antes de qualquer comando destrutivo', () => {
    const result = run({
      OLD_PROJECT_ID: 'projeto-antigo',
      NEW_PROJECT_ID: 'projeto-de-producao',
      CURRENT_PRODUCTION_PROJECT_ID: 'projeto-de-producao',
      OLD_DATABASE_URL: 'postgres://nao-usada',
      NEON_API_KEY: 'nao-usada',
      RESEND_API_KEY: 're_nao_usada',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/projeto de produção atual/);
    // A recusa vem antes de segredos, ferramentas e banco: nenhuma etapa pode
    // ter começado (o script só imprime "== ... ==" depois da checagem).
    expect(result.stderr).not.toMatch(/defina OLD_DATABASE_URL|defina NEON_API_KEY/);
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toMatch(/== (projeto|Neon Auth|roles|dump|restauração)/);
  });

  it('recusa a produção mesmo com os segredos ausentes', () => {
    // Prova que a checagem de produção vem antes da leitura de segredos: se ela
    // não existisse, o script morreria em "defina OLD_DATABASE_URL".
    const result = run({
      OLD_PROJECT_ID: 'projeto-antigo',
      NEW_PROJECT_ID: 'projeto-de-producao',
      CURRENT_PRODUCTION_PROJECT_ID: 'projeto-de-producao',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/projeto de produção atual/);
    expect(result.stderr).not.toMatch(/defina OLD_DATABASE_URL/);
  });
});
