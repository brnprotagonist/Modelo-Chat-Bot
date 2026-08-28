import { z } from 'zod';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { configureWhatsAppIntegration } from '@pulso/database';

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    PILOT_OWNER_AUTH_SUBJECT: z.string().min(1),
    PILOT_OWNER_EMAIL: z.string().email(),
    PILOT_OWNER_DISPLAY_NAME: z.string().min(1).default('Daniel Prado'),
    PILOT_META_PHONE_NUMBER_ID: z.string().min(1).optional(),
  })
  .parse(process.env);

await bootstrapRobinsonOwner(env.DATABASE_URL, {
  authSubject: env.PILOT_OWNER_AUTH_SUBJECT,
  email: env.PILOT_OWNER_EMAIL,
  displayName: env.PILOT_OWNER_DISPLAY_NAME,
});

if (env.PILOT_META_PHONE_NUMBER_ID) {
  await configureWhatsAppIntegration(env.DATABASE_URL, {
    tenantId: '11111111-1111-4111-8111-111111111111',
    phoneNumberId: env.PILOT_META_PHONE_NUMBER_ID,
  });
}
