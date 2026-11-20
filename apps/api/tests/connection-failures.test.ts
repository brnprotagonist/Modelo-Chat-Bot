import { describe, expect, it } from 'vitest';
import {
  classifyConnectionFailure,
  connectionFailureFingerprint,
  sanitizeConnectionFailureParams,
  whatsAppSupportUrl,
} from '../src/onboarding/connection-failures.js';

function longValue() {
  return 'x'.repeat(700);
}

describe('WhatsApp connection failure helpers', () => {
  it('drops status, credentials and personal contact keys before storing', () => {
    const sanitized = sanitizeConnectionFailureParams({
      status: 'failure',
      code: '1690114',
      state: 'opaque-state',
      access_token: 'secret-token',
      client_secret: 'secret',
      password: 'secret',
      api_key: 'secret',
      authorization: 'Bearer secret',
      session_id: 'session',
      signature: 'signature',
      phone_number: '5511999999999',
      email: 'person@example.test',
      error_message: 'Você atingiu o limite do número de negócios',
      error_subcode: '1690114',
    });

    expect(sanitized).toEqual({
      error_message: 'Você atingiu o limite do número de negócios',
      error_subcode: '1690114',
    });
  });

  it('truncates values to 500 characters and keeps at most 30 keys', () => {
    expect(sanitizeConnectionFailureParams({ long: longValue() }).long).toHaveLength(500);

    const input: Record<string, string> = {};
    for (let index = 0; index < 40; index += 1) {
      input[`field_${String(index).padStart(2, '0')}`] = `value-${index}`;
    }
    const sanitized = sanitizeConnectionFailureParams(input);

    expect(Object.keys(sanitized)).toHaveLength(30);
    expect(Object.keys(sanitized)).toEqual([
      'field_00',
      'field_01',
      'field_02',
      'field_03',
      'field_04',
      'field_05',
      'field_06',
      'field_07',
      'field_08',
      'field_09',
      'field_10',
      'field_11',
      'field_12',
      'field_13',
      'field_14',
      'field_15',
      'field_16',
      'field_17',
      'field_18',
      'field_19',
      'field_20',
      'field_21',
      'field_22',
      'field_23',
      'field_24',
      'field_25',
      'field_26',
      'field_27',
      'field_28',
      'field_29',
    ]);
  });

  it('classifies the business portfolio limit by the Meta code or by the words', () => {
    expect(classifyConnectionFailure({ error: 'Erro #1690114 da Meta' })).toBe('portfolio_limit');
    expect(classifyConnectionFailure({ error: 'business limit reached' })).toBe('portfolio_limit');
    expect(classifyConnectionFailure({ error: 'portfolio limit reached' })).toBe('portfolio_limit');
    expect(classifyConnectionFailure({ error: 'limite de negócio atingido' })).toBe(
      'portfolio_limit',
    );
    expect(classifyConnectionFailure({ error: 'limite de negocio atingido' })).toBe(
      'portfolio_limit',
    );
    expect(classifyConnectionFailure({ error: 'limite de portfólio atingido' })).toBe(
      'portfolio_limit',
    );
    expect(classifyConnectionFailure({ error: 'limit reached' })).toBeNull();
  });

  it('classifies a number still registered elsewhere', () => {
    expect(classifyConnectionFailure({ error: 'number already registered' })).toBe(
      'number_registered',
    );
    expect(classifyConnectionFailure({ error: 'número já registrado' })).toBe('number_registered');
  });

  it('classifies a restricted account or portfolio', () => {
    for (const text of ['restricted', 'banned', 'disabled', 'conta bloqueada', 'conta restrita']) {
      expect(classifyConnectionFailure({ error: text })).toBe('restricted_account');
    }
  });

  it('prefers the portfolio limit and the registered number over a restricted account', () => {
    expect(classifyConnectionFailure({ error: '#1690114 registered restricted' })).toBe(
      'portfolio_limit',
    );
    expect(classifyConnectionFailure({ error: 'registered restricted' })).toBe('number_registered');
  });

  it('returns null when no rule matches', () => {
    expect(classifyConnectionFailure({ error: 'unknown failure' })).toBeNull();
    expect(classifyConnectionFailure({})).toBeNull();
  });

  it('uses the sorted sanitized JSON as the fingerprint', () => {
    const first = connectionFailureFingerprint({ b: '2', a: '1' });
    const second = connectionFailureFingerprint({ a: '1', b: '2' });
    const other = connectionFailureFingerprint({ a: '1', b: '3' });

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(other);
  });

  it('accepts only WhatsApp support URLs', () => {
    expect(whatsAppSupportUrl('https://wa.me/15550000000')).toBe('https://wa.me/15550000000');
    expect(whatsAppSupportUrl('https://api.whatsapp.com/send?phone=15550000000')).toBe(
      'https://api.whatsapp.com/send?phone=15550000000',
    );
    expect(whatsAppSupportUrl(' https://wa.me/15550000000 ')).toBe('https://wa.me/15550000000');
    expect(whatsAppSupportUrl('https://example.test/support')).toBeNull();
    expect(whatsAppSupportUrl('http://wa.me/15550000000')).toBeNull();
    expect(whatsAppSupportUrl('')).toBeNull();
    expect(whatsAppSupportUrl(null)).toBeNull();
    expect(whatsAppSupportUrl(undefined)).toBeNull();
  });
});
