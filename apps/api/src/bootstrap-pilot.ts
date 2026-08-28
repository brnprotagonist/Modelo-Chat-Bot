import { z } from 'zod';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    PILOT_OWNER_AUTH_SUBJECT: z.string().min(1),
    PILOT_OWNER_EMAIL: z.string().email(),
    PILOT_OWNER_DISPLAY_NAME: z.string().min(1).default('Daniel Prado'),
  })
  .parse(process.env);

await bootstrapRobinsonOwner(env.DATABASE_URL, {
  authSubject: env.PILOT_OWNER_AUTH_SUBJECT,
  email: env.PILOT_OWNER_EMAIL,
  displayName: env.PILOT_OWNER_DISPLAY_NAME,
});
