import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ConfirmBox,
  confirmErrorMessage,
  runConfirmedAction,
  type ConfirmRunState,
} from '../src/ui/confirm-dialog';
import { Popup, cycleFocus, focusFirst, popupExitMs, restoreFocus } from '../src/ui/popup';

function html(node: Parameters<typeof renderToStaticMarkup>[0]) {
  return renderToStaticMarkup(node);
}

describe('Popup', () => {
  it('abre com título, descrição, conteúdo e rodapé fixo', () => {
    const markup = html(
      createElement(Popup, {
        title: 'Adicionar serviço',
        icon: 'tag',
        size: 'wide',
        description: 'Descreva o serviço como você fala com o cliente.',
        onClose: () => {},
        footer: createElement('button', { type: 'button' }, 'Salvar serviço'),
        children: createElement('p', null, 'Conteúdo em seções'),
      }),
    );
    expect(markup).toContain('class="ui-popup ui-popup-wide"');
    expect(markup).toContain('Adicionar serviço');
    expect(markup).toContain('Descreva o serviço como você fala com o cliente.');
    expect(markup).toContain('Conteúdo em seções');
    expect(markup).toContain('ui-popup-footer');
    expect(markup).toContain('Salvar serviço');
    expect(markup).toContain('aria-labelledby');
    expect(markup).toContain('aria-label="Fechar painel"');
    expect(markup).toContain('ui-popup-badge');
  });

  it('fechado não renderiza o rodapé nem o conteúdo como modal aberto', () => {
    const markup = html(
      createElement(Popup, {
        title: 'Mais ajustes',
        open: false,
        onClose: () => {},
        children: createElement('p', null, 'Editor'),
      }),
    );
    expect(markup).not.toContain('open=""');
    expect(markup).not.toContain('ui-popup-footer');
  });

  it('é o único modal: role dialog, aria-modal e título rotulado', () => {
    const markup = html(
      createElement(Popup, {
        title: 'Publicar agora?',
        description: 'A IA usa a versão nova na próxima mensagem.',
        onClose: () => {},
        children: createElement('p', null, 'Conteúdo'),
      }),
    );
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toMatch(/aria-labelledby="[^"]+"/);
    expect(markup).toMatch(/<h2 id="[^"]+">Publicar agora\?<\/h2>/);
  });

  it('anima a saída dentro da faixa de 140–220 ms do design', () => {
    expect(popupExitMs).toBeGreaterThanOrEqual(140);
    expect(popupExitMs).toBeLessThanOrEqual(220);
  });
});

describe('foco do painel', () => {
  const target = () => ({ focus: vi.fn(), isConnected: true });

  it('o Tab anda em ciclo e volta para o outro lado nas pontas', () => {
    const first = target();
    const second = target();
    const third = target();
    const items = [first, second, third];

    expect(cycleFocus(items, first, false)).toBe(second);
    expect(cycleFocus(items, third, false)).toBe(first);
    expect(cycleFocus(items, first, true)).toBe(third);
    expect(cycleFocus(items, second, true)).toBe(first);
  });

  it('sem foco dentro do painel, entra pela borda certa', () => {
    const first = target();
    const last = target();
    expect(cycleFocus([first, last], null, false)).toBe(first);
    expect(cycleFocus([first, last], null, true)).toBe(last);
    expect(cycleFocus([], null, false)).toBeNull();
  });

  it('devolve o foco ao abridor e ignora quem saiu da página', () => {
    const opener = target();
    const disconnected = { ...target(), isConnected: false };
    restoreFocus(opener);
    expect(opener.focus).toHaveBeenCalledOnce();
    restoreFocus(disconnected);
    expect(disconnected.focus).not.toHaveBeenCalled();
    restoreFocus(null);
  });

  it('foca o campo marcado, senão o primeiro focável, senão o painel', () => {
    const marked = target();
    focusFirst({
      querySelector: () => marked,
      querySelectorAll: () => [],
    });
    expect(marked.focus).toHaveBeenCalledOnce();

    const first = target();
    focusFirst({
      querySelector: () => null,
      querySelectorAll: () => [first],
    });
    expect(first.focus).toHaveBeenCalledOnce();

    const panel = target();
    focusFirst({ querySelector: () => null, querySelectorAll: () => [], focus: panel.focus });
    expect(panel.focus).toHaveBeenCalledOnce();
  });
});

describe('ConfirmBox', () => {
  it('mostra título curto, texto e as duas ações', () => {
    const markup = html(
      createElement(ConfirmBox, {
        title: 'Publicar esta configuração no WhatsApp agora?',
        text: 'A partir da próxima mensagem, a IA usa esta versão.',
        confirmLabel: 'Publicar',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(markup).toContain('Publicar esta configuração no WhatsApp agora?');
    expect(markup).toContain('A partir da próxima mensagem, a IA usa esta versão.');
    expect(markup).toContain('data-tone="default"');
    expect(markup).toContain('data-autofocus');
    expect(markup).toContain('>Publicar<');
    expect(markup).toContain('>Cancelar<');
    expect(markup).not.toContain('ui-confirm-error');
  });

  it('ação destrutiva usa o tom de erro', () => {
    const markup = html(
      createElement(ConfirmBox, {
        title: 'Cancelar a assinatura?',
        tone: 'danger',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(markup).toContain('data-tone="danger"');
    expect(markup).toContain('>Confirmar<');
  });

  it('durante a espera, desabilita as ações e mostra o giro', () => {
    const markup = html(
      createElement(ConfirmBox, {
        title: 'Liberar a conta?',
        pending: true,
        confirmLabel: 'Liberar conta',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('Aguarde…');
    expect(markup).not.toContain('>Liberar conta<');
    expect(markup.match(/disabled=""/g)?.length).toBe(2);
    expect(markup).toContain('ui-confirm-spinner');
  });

  it('erro aparece com a mensagem e "Tentar de novo"', () => {
    const markup = html(
      createElement(ConfirmBox, {
        title: 'Apagar esta conversa?',
        error: 'Não foi possível concluir. Tente de novo.',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('Não foi possível concluir. Tente de novo.');
    expect(markup).toContain('Tentar de novo');
  });
});

describe('runConfirmedAction', () => {
  it('avisa a espera e conclui quando a promessa resolve', async () => {
    const states: ConfirmRunState[] = [];
    const done = await runConfirmedAction(
      async () => {},
      (state) => states.push(state),
    );
    expect(done).toBe(true);
    expect(states.map((state) => state.status)).toEqual(['pending', 'idle']);
  });

  it('quando rejeita, devolve a mensagem do erro para "Tentar de novo"', async () => {
    const states: ConfirmRunState[] = [];
    const done = await runConfirmedAction(
      () => Promise.reject(new Error('A Kapso não respondeu.')),
      (state) => states.push(state),
    );
    expect(done).toBe(false);
    expect(states.at(-1)).toEqual({ status: 'error', message: 'A Kapso não respondeu.' });
  });
});

describe('confirmErrorMessage', () => {
  it('usa a mensagem do erro e cai no texto padrão', () => {
    expect(confirmErrorMessage(new Error('Falhou no servidor.'))).toBe('Falhou no servidor.');
    expect(confirmErrorMessage('qualquer coisa')).toBe('Não foi possível concluir. Tente de novo.');
  });
});
