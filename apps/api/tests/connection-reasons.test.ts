import { describe, expect, it } from 'vitest';
import { describeConnectionReason } from '../src/onboarding/connection-reasons.js';

describe('describeConnectionReason', () => {
  it('explains the app inactivity of 14 and 30 days and how to reconnect', () => {
    expect(describeConnectionReason('PRIMARY_INACTIVITY')).toEqual({
      title: 'O WhatsApp Business ficou 14 dias sem ser aberto no celular.',
      step: 'Abra o app e toque em Reconectar.',
    });
    expect(describeConnectionReason('COMPANION_INACTIVITY').title).toContain('30 dias');
    expect(describeConnectionReason('COMPANION_INACTIVITY').step).toContain('Reconectar');
  });

  it('names the app disconnect and the number moved to another phone', () => {
    expect(describeConnectionReason('ACCOUNT_DISCONNECTED').title).toBe(
      'A conta foi desconectada pelo app.',
    );
    expect(describeConnectionReason('USER_RE_REGISTERED').title).toBe(
      'O número foi registrado em outro aparelho.',
    );
    expect(describeConnectionReason('CHANGE_NUMBER').title).toContain('número');
    expect(describeConnectionReason('CHANGE_NUMBER').step).toContain('Reconectar');
  });

  it('covers the remaining Meta reasons', () => {
    for (const code of [
      'BUSINESS_DOWNGRADE',
      'ACCOUNT_OFFBOARDED',
      'PARTNER_REMOVED',
      'PARTNER_APP_UNINSTALLED',
      'ACCOUNT_DELETED',
      'DISABLED_UPDATE',
      'ACCOUNT_RESTRICTION',
      'ACCOUNT_VIOLATION',
    ]) {
      const reason = describeConnectionReason(code);
      expect(reason.title.length).toBeGreaterThan(10);
      expect(reason.step).toContain('Reconectar');
    }
    expect(describeConnectionReason('ACCOUNT_RESTRICTION').title).toBe(
      'A Meta restringiu a conta.',
    );
  });

  it('covers every probe reason with a Reconectar step', () => {
    for (const code of [
      'phone_disconnected',
      'messaging_blocked',
      'token_invalid',
      'unhealthy',
      'messaging_limited',
      'degraded',
      'probe_error',
    ]) {
      const reason = describeConnectionReason(code);
      expect(reason.title.length).toBeGreaterThan(10);
      expect(reason.step).toContain('Reconectar');
    }
    expect(describeConnectionReason('phone_disconnected').title).toBe(
      'O WhatsApp Business não está mais conectado.',
    );
  });

  it('asks to open the app for the 10-day inactivity reminder', () => {
    expect(describeConnectionReason('app_inactivity_reminder')).toEqual({
      title: 'O WhatsApp Business está há 10 dias sem ser aberto no celular.',
      step: 'Abra o WhatsApp Business no celular para manter a conexão ativa.',
    });
  });

  it('covers every probe code the classifier can return', () => {
    // Mantém o mapa em dia com PhoneHealthReasonCode sem importar o tipo no runtime.
    const probeCodes = [
      'phone_disconnected',
      'messaging_blocked',
      'token_invalid',
      'unhealthy',
      'messaging_limited',
      'business_initiated_limited',
      'degraded',
      'probe_error',
    ] as const;
    for (const code of probeCodes) {
      expect(describeConnectionReason(code)).not.toEqual(describeConnectionReason('desconhecido'));
    }
  });

  it('explains the limit that only affects business-initiated messages without asking for action', () => {
    expect(describeConnectionReason('business_initiated_limited')).toEqual({
      title: 'Conectado. A Meta pede um cartão só para mensagens que a empresa inicia.',
      step: 'A Pulso só responde seus clientes, então não há cobrança. Você não precisa fazer nada.',
    });
    expect(describeConnectionReason('business_initiated_limited').step).not.toContain('Reconectar');
  });

  it('returns a generic text with Reconectar for unknown or empty codes', () => {
    for (const code of [null, '', 'ALGO_NOVO', '   ']) {
      const reason = describeConnectionReason(code);
      expect(reason.title.length).toBeGreaterThan(10);
      expect(reason.step).toBe('Toque em Reconectar.');
    }
  });
});
