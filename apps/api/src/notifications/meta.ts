import type { NotificationExternalAdapter } from './worker.js';
import { createMetaWhatsAppTemplateSender } from '../sales/meta.js';

export function createMetaNotificationAdapter(input: {
  tenantId: string;
  accessToken: string;
  graphApiVersion: string;
  phoneNumberId: string;
  templateName: string;
  templateLanguage: string;
  recipients: Record<string, string>;
}): NotificationExternalAdapter {
  const sendTemplate = createMetaWhatsAppTemplateSender({
    accessToken: input.accessToken,
    graphApiVersion: input.graphApiVersion,
  });

  return {
    async send({ recipientAuthSubject, tenantId }) {
      if (tenantId !== input.tenantId)
        throw new Error('External notification channel is not configured for this company');
      const to = input.recipients[recipientAuthSubject];
      if (!to) throw new Error('External notification recipient is not configured');
      await sendTemplate({
        phoneNumberId: input.phoneNumberId,
        to,
        templateName: input.templateName,
        languageCode: input.templateLanguage,
      });
    },
  };
}
