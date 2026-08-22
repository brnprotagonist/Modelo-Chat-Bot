import { z } from 'zod';

export const businessIdSchema = z.string().uuid();
export const businessRoleSchema = z.enum(['owner', 'admin', 'agent']);

export const businessSchema = z.object({
  id: businessIdSchema,
  name: z.string().min(1).max(160),
  slug: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .min(2)
    .max(80),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type Business = z.infer<typeof businessSchema>;
export type BusinessRole = z.infer<typeof businessRoleSchema>;
