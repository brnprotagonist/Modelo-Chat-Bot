import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AssistantConfigurator } from '../src/assistant-configurator';
import { AssistantServicePanel } from '../src/assistant-service-panel';

// Guarda das reestruturações de exhaustive-deps: os valores de abertura do
// painel de serviço e a tela do configurador continuam os mesmos.
describe('reestruturações de exhaustive-deps', () => {
  it('painel de serviço abre com o item inicial e a agenda da montagem', () => {
    const markup = renderToStaticMarkup(
      createElement(AssistantServicePanel, {
        text: '',
        onTextChange: vi.fn(),
        existingNames: [],
        onSave: vi.fn(),
        agendaConnected: true,
        initial: {
          kind: 'SERVICE',
          name: 'Depilação',
          priceCents: 15000,
          chargedBy: 'sessão',
        },
        initialAgendaService: { durationMinutes: 45, capacity: 2 },
      }),
    );
    expect(markup).toContain('value="Depilação"');
    expect(markup).toContain('value="150,00"');
    expect(markup).toContain('value="sessão"');
    expect(markup).toContain('value="45"');
    expect(markup).toContain('value="2"');
  });

  it('configurador monta com o composer visível', () => {
    const markup = renderToStaticMarkup(
      createElement(AssistantConfigurator, {
        canSave: false,
        saveNotice: '',
        onConfiguration: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onTest: vi.fn(),
        onSession: vi.fn(),
        onReset: vi.fn(),
        onBusyChange: vi.fn(),
      }),
    );
    expect(markup).toContain('Peça uma mudança, do seu jeito…');
  });
});
