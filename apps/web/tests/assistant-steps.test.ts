import { describe, expect, it } from 'vitest';
import {
  advancedNextStep,
  assistantConversationDone,
  assistantStepFromHash,
  mergeTestedQuestions,
} from '../src/assistant';
import { catalogPublishingEnabled } from '../src/assistant-catalog.js';

describe('assistant step sub-routes', () => {
  it('opens the step named by the sub-route', () => {
    expect(assistantStepFromHash('#assistente')).toBe('conversar');
    expect(assistantStepFromHash('#assistente/testar')).toBe('testar');
    expect(assistantStepFromHash('#assistente/publicar')).toBe('publicar');
  });

  it('ignores other pages and unknown sub-routes', () => {
    expect(assistantStepFromHash('#crm')).toBeNull();
    expect(assistantStepFromHash('#perfil/whatsapp')).toBeNull();
    expect(assistantStepFromHash('#assistente/testar-extra')).toBeNull();
    expect(assistantStepFromHash('')).toBeNull();
  });
});

describe('assistant conversation done state', () => {
  it('is done only with no missing mandatory questions', () => {
    expect(assistantConversationDone([])).toBe(true);
    expect(assistantConversationDone(['discount'])).toBe(false);
    expect(assistantConversationDone(['discount', 'installments', 'deposit'])).toBe(false);
    expect(assistantConversationDone(['business'])).toBe(false);
  });

  it('is not done before the missing list is known', () => {
    expect(assistantConversationDone(undefined)).toBe(false);
    expect(assistantConversationDone(null)).toBe(false);
  });
});

describe('depois de Mais ajustes, uma etapa de cada vez', () => {
  it('vai para Testar enquanto as 3 perguntas não foram testadas', () => {
    expect(advancedNextStep(0)).toBe('testar');
    expect(advancedNextStep(2)).toBe('testar');
  });

  it('vai para Publicar só depois de testar', () => {
    expect(advancedNextStep(3)).toBe('publicar');
  });
});

describe('publicação do catálogo avulso', () => {
  it('fora do modo em etapas, nunca publica por aqui', () => {
    expect(catalogPublishingEnabled(true, true)).toBe(false);
    expect(catalogPublishingEnabled(true, false)).toBe(true);
    expect(catalogPublishingEnabled(false, false)).toBe(false);
  });
});

describe('tested questions count', () => {
  it('never shows less than the server already recorded', () => {
    expect(mergeTestedQuestions(0, 3)).toBe(3);
    expect(mergeTestedQuestions(1, 3)).toBe(3);
    expect(mergeTestedQuestions(0, 2)).toBe(2);
  });

  it('keeps the higher local count from this session', () => {
    expect(mergeTestedQuestions(2, 1)).toBe(2);
    expect(mergeTestedQuestions(5, 1)).toBe(5);
    expect(mergeTestedQuestions(0, 0)).toBe(0);
  });

  it('normalizes invalid counts', () => {
    expect(mergeTestedQuestions(-1, -2)).toBe(0);
    expect(mergeTestedQuestions(Number.NaN, 2)).toBe(2);
    expect(mergeTestedQuestions(0, 9)).toBe(3);
  });
});
