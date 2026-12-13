import { afterEach, describe, expect, it } from 'vitest';
import {
  assistantStepAfterPublish,
  nextStepAfter,
  nextStepAfterPublish,
  stepsFromProgress,
} from '../src/first-steps';

type Progress = Parameters<typeof nextStepAfter>[0];

const facts: Progress['facts'] = {
  assistantExplained: true,
  assistantPublished: false,
  questionsTested: 3,
  simulatorTested: true,
  subscriptionActive: false,
  subscriptionAllowsAi: true,
  whatsappConnected: false,
  aiEnabled: false,
  firstConversation: false,
};

function progress(next: Partial<Progress['facts']>, billingEnabled = false): Progress {
  return { selfService: true, step: 'publish', billingEnabled, facts: { ...facts, ...next } };
}

const realWindow = globalThis.window;
function at(hash: string, pathname = '/') {
  Object.defineProperty(globalThis, 'window', {
    value: { location: { hash, pathname } },
    configurable: true,
  });
}

afterEach(() => {
  Object.defineProperty(globalThis, 'window', { value: realWindow, configurable: true });
});

describe('continuous first steps', () => {
  it('moves from a fresh publication to the WhatsApp connection', () => {
    at('#assistente');
    const next = nextStepAfter(progress({}), progress({ assistantPublished: true }));
    expect(next?.key).toBe('connect');
    expect(next?.href).toBe('#perfil/whatsapp');
  });

  it('moves from a connected WhatsApp to turning the AI on', () => {
    at('#perfil/whatsapp');
    const before = progress({ assistantPublished: true });
    const after = progress({ assistantPublished: true, whatsappConnected: true });
    expect(nextStepAfter(before, after)?.href).toBe('/ligar-ia');
  });

  it('moves from the paid subscription to the connection when billing is on', () => {
    at('#perfil/assinatura');
    const before = progress({ assistantPublished: true, subscriptionAllowsAi: false }, true);
    const after = progress({ assistantPublished: true, subscriptionAllowsAi: true }, true);
    expect(nextStepAfter(before, after)?.href).toBe('#perfil/whatsapp');
  });

  it('never pulls the owner away from another page', () => {
    at('#crm');
    expect(nextStepAfter(progress({}), progress({ assistantPublished: true }))).toBeNull();
  });

  it('keeps the owner on the page when nothing finished', () => {
    at('#assistente');
    expect(nextStepAfter(progress({}), progress({}))).toBeNull();
  });

  it('moves the assistant page to step 2 when publishing before testing', () => {
    at('#assistente');
    const before = progress({ questionsTested: 1, simulatorTested: false });
    const after = progress({
      questionsTested: 1,
      simulatorTested: false,
      assistantPublished: true,
    });
    expect(nextStepAfterPublish(before, after)?.key).toBe('test');
    expect(assistantStepAfterPublish(before, after)).toBe('testar');
    // A navegação entre telas continua sem destino: o passo é na mesma tela.
    expect(nextStepAfter(before, after)).toBeNull();
  });

  it('keeps the assistant page unchanged when the next step is on another page', () => {
    at('#assistente');
    const before = progress({});
    const after = progress({ assistantPublished: true });
    expect(nextStepAfterPublish(before, after)?.key).toBe('connect');
    expect(assistantStepAfterPublish(before, after)).toBeNull();
    expect(nextStepAfter(before, after)?.href).toBe('#perfil/whatsapp');
  });

  it('does not advance the assistant page outside the tutorial or when all steps are done', () => {
    at('#assistente');
    const before = progress({ questionsTested: 1, simulatorTested: false });
    const published = progress({
      questionsTested: 1,
      simulatorTested: false,
      assistantPublished: true,
    });
    expect(assistantStepAfterPublish(before, { ...published, selfService: false })).toBeNull();
    expect(nextStepAfterPublish(before, { ...published, selfService: false })).toBeNull();
    const allDone = progress({
      assistantPublished: true,
      whatsappConnected: true,
      aiEnabled: true,
      firstConversation: true,
    });
    expect(nextStepAfterPublish(before, allDone)).toBeNull();
    expect(assistantStepAfterPublish(before, allDone)).toBeNull();
  });

  it('links test and publish to their own assistant sub-routes', () => {
    const steps = stepsFromProgress(progress({}));
    expect(steps.find((step) => step.key === 'explain')?.href).toBe('#assistente');
    expect(steps.find((step) => step.key === 'test')?.href).toBe('#assistente/testar');
    expect(steps.find((step) => step.key === 'publish')?.href).toBe('#assistente/publicar');
  });

  it('treats every assistant sub-route as the same page, with no navigation loop', () => {
    // Terminar de testar na sub-rota de teste não navega para a de publicar.
    at('#assistente/testar');
    const testingBefore = progress({ questionsTested: 1, simulatorTested: false });
    const testingAfter = progress({ questionsTested: 3 });
    expect(nextStepAfter(testingBefore, testingAfter)).toBeNull();
    // Terminar de explicar na tela não navega para a sub-rota de teste.
    const explainingBefore = progress({ assistantExplained: false, questionsTested: 0 });
    expect(nextStepAfter(explainingBefore, progress({ questionsTested: 0 }))).toBeNull();
    // Publicar a partir de qualquer sub-rota ainda leva ao próximo passo em outra tela.
    at('#assistente/publicar');
    expect(nextStepAfter(progress({}), progress({ assistantPublished: true }))?.href).toBe(
      '#perfil/whatsapp',
    );
    at('#assistente/testar');
    expect(
      assistantStepAfterPublish(
        testingBefore,
        progress({ questionsTested: 1, simulatorTested: false, assistantPublished: true }),
      ),
    ).toBe('testar');
  });

  it('leaves the AI activation page to its own celebration', () => {
    at('', '/ligar-ia');
    const before = progress({ assistantPublished: true, whatsappConnected: true });
    const after = progress({ assistantPublished: true, whatsappConnected: true, aiEnabled: true });
    expect(nextStepAfter(before, after)).toBeNull();
  });
});
