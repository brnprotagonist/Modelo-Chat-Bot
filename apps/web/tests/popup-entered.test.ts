import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { clearPopupEntered, markPopupEntered, popupEnterMs } from '../src/ui/popup';

describe('entrada do pop-up', () => {
  it('termina dentro da faixa de 140–220 ms do design', () => {
    expect(popupEnterMs).toBeGreaterThanOrEqual(140);
    expect(popupEnterMs).toBeLessThanOrEqual(220);
  });

  it('marca e limpa a entrada concluída no painel', () => {
    const element = { dataset: {} as Record<string, string | undefined> };
    markPopupEntered(element as unknown as HTMLElement);
    expect(element.dataset.entered).toBe('true');
    clearPopupEntered(element as unknown as HTMLElement);
    expect(element.dataset.entered).toBeUndefined();
  });

  it('anima a entrada só antes da marca de concluída, no desktop e no celular', async () => {
    const css = await readFile(new URL('../src/ui/popup.css', import.meta.url), 'utf8');
    const entrance = '.ui-popup[open]:not([data-entered]):not([data-closing])';
    expect(css.split(entrance)).toHaveLength(3);
    expect(css).toContain('animation: ui-popup-in');
    expect(css).toContain('animation: ui-popup-sheet-in');
    expect(css).toContain('.ui-popup[data-closing] {');
  });
});
