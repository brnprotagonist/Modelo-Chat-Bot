import { z } from 'zod';
import { bootstrapPlatformAdmin } from '@pulso/database/bootstrap-platform-admin';

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    PLATFORM_ADMIN_AUTH_SUBJECT: z.string().min(1),
    PLATFORM_ADMIN_EMAIL: z.string().email(),
    PLATFORM_ADMIN_DISPLAY_NAME: z.string().min(1),
  })
  .parse(process.env);

await bootstrapPlatformAdmin(env.DATABASE_URL, {
  authSubject: env.PLATFORM_ADMIN_AUTH_SUBJECT,
  email: env.PLATFORM_ADMIN_EMAIL,
  displayName: env.PLATFORM_ADMIN_DISPLAY_NAME,
});

console.log('platform admin bootstrap: ok');
