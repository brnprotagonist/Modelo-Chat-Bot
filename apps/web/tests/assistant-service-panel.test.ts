import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AssistantServicePanel } from '../src/assistant-service-panel';
import { clientesPorHorarioHelp, conectarGoogleAgendaLine } from '../src/integrations-agenda-model';

function renderPanel(props: { agendaConnected?: boolean; scheduledValues?: boolean }) {
  const markup = renderToStaticMarkup(
    createElement(AssistantServicePanel, {
      text: '',
      onTextChange: vi.fn(),
      existingNames: [],
      onSave: vi.fn(),
      agendaConnected: props.agendaConnected,
      ...(props.scheduledValues
        ? { initialAgendaService: { durationMinutes: 60, capacity: 1 } }
        : {}),
    }),
  );
  return markup.replaceAll('&gt;', '>');
}

describe('AssistantServicePanel agenda fields', () => {
  it('without Google linked shows only the connect line and no agenda fields', () => {
    const markup = renderPanel({ agendaConnected: false });
    expect(markup).toContain(conectarGoogleAgendaLine);
    expect(markup).not.toContain('Precisa de horário marcado');
    expect(markup).not.toContain('Duração (minutos)');
    expect(markup).not.toContain('Clientes por horário');
  });

  it('with Google linked shows the toggle; scheduled values open the fields with the help text', () => {
    const markup = renderPanel({ agendaConnected: true, scheduledValues: true });
    expect(markup).toContain('Precisa de horário marcado');
    expect(markup).toContain('Duração (minutos)');
    expect(markup).toContain('value="60"');
    expect(markup).toContain('Clientes por horário');
    expect(markup).toContain(clientesPorHorarioHelp);
    expect(markup).toContain('value="1"');
    expect(markup).not.toContain(conectarGoogleAgendaLine);
  });

  it('with Google linked and no saved agenda service starts unscheduled', () => {
    const markup = renderPanel({ agendaConnected: true });
    expect(markup).toContain('Precisa de horário marcado');
    expect(markup).not.toContain('Duração (minutos)');
    expect(markup).not.toContain(clientesPorHorarioHelp);
  });
});
