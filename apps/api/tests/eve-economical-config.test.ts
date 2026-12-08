import { access, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);

describe('Eve economical runtime contract', () => {
  it('keeps the sales behavior in static instructions with no model-facing skill tools', async () => {
    const agent = await readFile(new URL('apps/eve-agent/agent/agent.ts', root), 'utf8');
    const instructions = await readFile(
      new URL('apps/eve-agent/agent/instructions.md', root),
      'utf8',
    );

    expect(agent).toContain('defaultTools: false');
    expect(agent).toContain('maxInputTokensPerSession: 1');
    expect(instructions).toContain('Descoberta consultiva');
    expect(instructions).toContain('AICRA');
    expect(instructions).toContain('Fechamento progressivo');
    expect(instructions).toContain('Retorno e relacionamento');

    await expect(access(new URL('apps/eve-agent/agent/skills', root))).rejects.toThrow();
    await expect(
      access(new URL('apps/eve-agent/agent/tools/load_skill.ts', root)),
    ).rejects.toThrow();
  });

  it('keeps the static instruction between 8.000 and 10.000 characters', async () => {
    const instructions = await readFile(
      new URL('apps/eve-agent/agent/instructions.md', root),
      'utf8',
    );
    // Faixa econômica da fase 2 (docs/engineering/eve-instrucao-enxuta-20261208.md).
    // A instrução fixa é o começo do prompt e precisa caber no orçamento de
    // entrada sem expulsar as regras que o backend não garante.
    const characterCount = [...instructions].length;
    expect(characterCount).toBeGreaterThanOrEqual(8_000);
    expect(characterCount).toBeLessThanOrEqual(10_000);
  });
});
