import { z } from 'zod';

export type CatalogAvailability = {
  assistantCatalogEnabled?: boolean;
  assistantCatalogTenantSlug?: string;
};

export function catalogAvailable(tenantSlug: string, options: CatalogAvailability): boolean {
  return (
    options.assistantCatalogEnabled === true &&
    options.assistantCatalogTenantSlug !== undefined &&
    (options.assistantCatalogTenantSlug === '*' ||
      options.assistantCatalogTenantSlug === tenantSlug)
  );
}

export const catalogEntrySchema = z
  .object({
    kind: z.enum(['SERVICE', 'PRODUCT']),
    name: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[\p{L}\p{N} .,&/()-]+$/u),
    priceCents: z.number().int().min(100).max(100_000_000).nullable(),
    unit: z.enum(['UNSPECIFIED', 'SESSION', 'UNIT', 'COURSE']),
    scope: z.string().trim().max(500).optional(),
    durationDays: z.number().int().min(1).max(365).nullable().optional(),
  })
  .strict();

export const publishCatalogSchema = z
  .object({
    expectedVersion: z.number().int().min(0).max(2147483646),
    entries: z.array(catalogEntrySchema).max(20),
    confirmed: z.literal(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    const names = new Set<string>();
    for (const [index, entry] of value.entries.entries()) {
      const key = entry.name.toLocaleLowerCase('pt-BR');
      if (names.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'name'],
          message: 'Serviço ou produto duplicado.',
        });
      names.add(key);
    }
  });
export type CatalogEntry = z.infer<typeof catalogEntrySchema>;
