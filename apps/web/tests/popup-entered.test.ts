import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { clearPopupEntered, isPopupEntranceAnimation, markPopupEntered } from '../src/ui/popup';

describe('entrada do pop-up', () => {
  it('reconhece as animações de entrada e ignora as de saída e dos filhos', () => {
    expect(isPopupEntranceAnimation('ui-popup-in')).toBe(true);
    expect(isPopupEntranceAnimation('ui-popup-sheet-in')).toBe(true);
    expect(isPopupEntranceAnimation('ui-popup-out')).toBe(false);
    expect(isPopupEntranceAnimation('ui-popup-sheet-out')).toBe(false);
    expect(isPopupEntranceAnimation('ui-popup-badge-in')).toBe(false);
    expect(isPopupEntranceAnimation('ui-popup-rise')).toBe(false);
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
