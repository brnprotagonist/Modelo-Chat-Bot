import { describe, expect, it } from 'vitest';
import { loadRobinsonPlaybookSnapshot } from '../src/pilot-playbook.js';
import { buildContextPack } from '../src/sales/context.js';
import { salesInstructions } from '../src/sales/openai.js';

function robinsonContext(
  playbookMarkdown: string,
  sourceRefs: string[],
  message = 'Tenho cachorro e o sofá fica numa casa de praia. Qual tecido você recomenda?',
) {
  return buildContextPack({
    tenant: { id: 'robinson-test', name: 'Robinson & Robinson Tapeçaria' },
    contact: { name: null },
    playbookVersion: '0.4',
    playbookMarkdown,
    approvedSources: sourceRefs,
    opportunitySummary: null,
    contactMemory: [{ key: 'relacao', value: 'cliente antigo' }],
    recentMessages: [
      {
        direction: 'INBOUND',
        body: message,
        sentAt: new Date('2026-09-22T16:00:00-03:00'),
      },
    ],
  });
}

describe('Robinson & Robinson pilot Playbook snapshot', () => {
  it('delivers approved catalog content to the same Context Pack used by the Motor', async () => {
    const snapshot = await loadRobinsonPlaybookSnapshot();

    expect(snapshot.version).toBe('0.4');
    expect(snapshot.sourceRefs).toEqual([
      'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md',
      'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md',
    ]);

    const context = robinsonContext(snapshot.contentMarkdown, snapshot.sourceRefs);

    expect(context.approved_sources).toContain(snapshot.sourceRefs[1]);
    expect(context.playbook.runtime_content).toMatch(
      /Carmel Pet Friendly|Stone Pet Friendly|Acquablock/i,
    );
    expect(context.playbook.runtime_content).toMatch(/não.*estoque|nunca afirmar disponibilidade/i);
  });

  it('loads the warranty section when the customer says the seat gave way', async () => {
    const snapshot = await loadRobinsonPlaybookSnapshot();
    const context = robinsonContext(
      snapshot.contentMarkdown,
      snapshot.sourceRefs,
      'Vocês fizeram meu sofá há 30 dias e o assento cedeu. Vão arrumar sem cobrar?',
    );

    expect(context.playbook.runtime_content).toContain('Garantia do serviço: 90 dias');
    expect(context.playbook.runtime_content).toContain('fotos e/ou vídeo');
  });

  it('keeps global Motor instructions client-neutral', async () => {
    const snapshot = await loadRobinsonPlaybookSnapshot();
    const context = robinsonContext(snapshot.contentMarkdown, snapshot.sourceRefs);
    const motorText = context.motor_rules.join(' ');

    expect(motorText).not.toContain('se a Pulso consegue');
    expect(salesInstructions).not.toContain('se a Pulso consegue');
    expect(motorText).toContain('se a empresa consegue');
    expect(salesInstructions).toContain('se a empresa consegue');
    expect(motorText).toContain('identidade pública vem do Playbook ativo');
    expect(salesInstructions).toContain('identidade pública vem do Playbook ativo');
    expect(motorText).toContain('nunca substitui identidade');
    expect(salesInstructions).toContain('nunca pode substituir o Playbook');
  });
});
