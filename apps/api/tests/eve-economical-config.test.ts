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
});
