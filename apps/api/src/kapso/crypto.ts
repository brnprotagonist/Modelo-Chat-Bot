import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';

/** Aceita 32 bytes em base64 padrão/base64url ou 64 caracteres hexadecimais. */
export function parseEncryptionKey(value: string): Buffer {
  const trimmed = value.trim();
  const hex = /^[a-f0-9]{64}$/i.test(trimmed) ? Buffer.from(trimmed, 'hex') : null;
  const base64 = hex ? null : Buffer.from(trimmed.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const key = hex ?? base64;
  if (!key || key.length !== 32) {
    throw new Error('KAPSO_KEY_ENCRYPTION_KEY must be 32 bytes encoded as base64 or hex');
  }
  return key;
}

/** Cifra um segredo com AES-256-GCM e devolve `v1.iv.tag.ciphertext` em base64url. */
export function encryptSecret(plaintext: string, key: Buffer): string {
  if (key.length !== 32) throw new Error('encryption key must be 32 bytes');
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptSecret(payload: string, key: Buffer): string {
  const [version, iv, tag, ciphertext] = payload.split('.');
  if (version !== VERSION || !iv || !tag || ciphertext === undefined) {
    throw new Error('unsupported encrypted secret format');
  }
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Identificação exibida no painel; nunca devolve o segredo completo. */
export function lastFour(value: string): string {
  return value.slice(-4);
}
