import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';

export const metaOnboardingConfigSchema = z.object({
  appId: z.string().regex(/^\d+$/),
  appSecret: z.string().min(1),
  configId: z.string().regex(/^\d+$/),
  graphApiVersion: z.string().regex(/^v\d+\.\d+$/),
  encryptionKey: z.string().regex(/^[a-fA-F0-9]{64}$/),
});
export type MetaOnboardingConfig = z.infer<typeof metaOnboardingConfigSchema>;

export function parseMetaOnboardingEnv(source: Record<string, string | undefined>) {
  // Closing registration must not remove credentials used by connected companies.
  if (
    !source.META_ONBOARDING_APP_ID &&
    !source.META_ONBOARDING_CONFIG_ID &&
    !source.META_ONBOARDING_ENCRYPTION_KEY
  )
    return undefined;
  return metaOnboardingConfigSchema.parse({
    appId: source.META_ONBOARDING_APP_ID,
    appSecret: source.META_APP_SECRET,
    configId: source.META_ONBOARDING_CONFIG_ID,
    graphApiVersion: source.META_ONBOARDING_GRAPH_API_VERSION,
    encryptionKey: source.META_ONBOARDING_ENCRYPTION_KEY,
  });
}

export function encryptCredential(token: string, key: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), bytes].map((part) => part.toString('base64url')).join('.');
}

export function decryptCredential(value: string, key: string, context: string): string {
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('invalid_credential');
  const [iv, tag, bytes] = parts.map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv!);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(bytes!), decipher.final()]).toString('utf8');
}

export function createMetaCoexistenceConnector(config: MetaOnboardingConfig) {
  metaOnboardingConfigSchema.parse(config);
  const base = `https://graph.facebook.com/${config.graphApiVersion}`;
  async function request(path: string, init: RequestInit) {
    let response: Response;
    try {
      response = await fetch(`${base}/${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new Error('meta_connection_unavailable');
    }
    // Provider bodies can contain credentials and personal data; never expose them.
    if (!response.ok) throw new Error('meta_authorization_failed');
    return response.json() as Promise<unknown>;
  }
  return {
    async requestDataSync(input: {
      phoneNumberId: string;
      accessToken: string;
      kind: 'CONTACTS' | 'HISTORY';
    }) {
      if (!/^\d+$/.test(input.phoneNumberId)) throw new Error('invalid_meta_asset');
      let response: Response;
      try {
        response = await fetch(`${base}/${input.phoneNumberId}/smb_app_data`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${input.accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            sync_type: input.kind === 'CONTACTS' ? 'smb_app_state_sync' : 'history',
          }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new Error('sync_outcome_uncertain');
      }
      if (!response.ok) throw new Error('sync_request_rejected');
      const body = await response.json().catch(() => null);
      const parsed = z.object({ request_id: z.string().min(1).max(512) }).safeParse(body);
      if (!parsed.success) throw new Error('sync_outcome_uncertain');
      return { requestId: parsed.data.request_id };
    },
    async connect(input: { code: string; wabaId: string; phoneNumberId?: string | undefined }) {
      if (
        !/^\d+$/.test(input.wabaId) ||
        (input.phoneNumberId !== undefined && !/^\d+$/.test(input.phoneNumberId))
      ) {
        throw new Error('invalid_meta_asset');
      }
      const token = z.object({ access_token: z.string().min(1) }).parse(
        await request('oauth/access_token', {
          method: 'POST',
          body: new URLSearchParams({
            client_id: config.appId,
            client_secret: config.appSecret,
            code: input.code,
          }),
        }),
      ).access_token;
      const headers = { authorization: `Bearer ${token}` };
      const numbers = z
        .object({
          data: z.array(
            z.object({
              id: z.string(),
              display_phone_number: z.string(),
              is_on_biz_app: z.boolean().optional(),
              platform_type: z.string().optional(),
            }),
          ),
        })
        .parse(
          await request(
            `${input.wabaId}/phone_numbers?fields=id,display_phone_number,is_on_biz_app,platform_type&limit=100`,
            { headers },
          ),
        );
      const candidates = numbers.data.filter((item) =>
        input.phoneNumberId
          ? item.id === input.phoneNumberId
          : item.is_on_biz_app && item.platform_type === 'CLOUD_API',
      );
      if (candidates.length !== 1) throw new Error('coexistence_required');
      const number = candidates[0];
      if (!number?.is_on_biz_app || number.platform_type !== 'CLOUD_API')
        throw new Error('coexistence_required');
      const subscription = z.object({ success: z.literal(true) });
      subscription.parse(
        await request(`${input.wabaId}/subscribed_apps`, { method: 'POST', headers }),
      );
      return {
        accessToken: token,
        phoneNumberId: number.id,
        displayPhoneNumber: number.display_phone_number,
      };
    },
  };
}
