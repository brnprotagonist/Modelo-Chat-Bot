import type { NotificationExternalAdapter } from './worker.js';
import {
  createMetaWhatsAppTemplateSender,
  createWhatsAppTemplateSender,
} from '../sales/meta.js';
import type { WhatsAppTransportLookup } from '../whatsapp/transport.js';

export function createMetaNotificationAdapter(input: {
  accessToken: string;
  graphApiVersion: string;
  phoneNumberId: string;
  templateName: string;
  templateLanguage: string;
  recipients: Record<string, string>;
  /** Resolve o transporte pela empresa; sem isso, usa o n�mero/token globais. */
  resolveTransport?: WhatsAppTransportLookup;
  resolveTenantPhoneNumberId?: (tenantId: string) => Promise<string | null>;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}): NotificationExternalAdapter {
  const sendTemplate = input.resolveTransport
    ? createWhatsAppTemplateSender({
        resolveTransport: input.resolveTransport,
        ...(input.fetch ? { fetch: input.fetch } : {}),
      })
    : createMetaWhatsAppTemplateSender({
        accessToken: input.accessToken,
        graphApiVersion: input.graphApiVersion,
        ...(input.fetch ? { fetch: input.fetch } : {}),
      });

  return {
    async send({ recipientAuthSubject, tenantId }) {
      const to = input.recipients[recipientAuthSubject];
      if (!to) throw new Error('External notification recipient is not configured');
      const tenantNumber = input.resolveTenantPhoneNumberId
        ? await input.resolveTenantPhoneNumberId(tenantId)
        : null;
      await sendTemplate({
        phoneNumberId: tenantNumber ?? input.phoneNumberId,
        to,
        templateName: input.templateName,
        languageCode: input.templateLanguage,
      });
    },
  };
}
