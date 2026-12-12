import { afterEach, describe, expect, it } from 'vitest';
import { nextStepAfter } from '../src/first-steps';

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

  it('leaves the AI activation page to its own celebration', () => {
    at('', '/ligar-ia');
    const before = progress({ assistantPublished: true, whatsappConnected: true });
    const after = progress({ assistantPublished: true, whatsappConnected: true, aiEnabled: true });
    expect(nextStepAfter(before, after)).toBeNull();
  });
});
