import { z } from 'zod';
import { catalogEntrySchema } from './assistant-catalog.js';

export const companyCatalogEntrySchema = catalogEntrySchema.extend({
  currency: z.literal('BRL').default('BRL'),
  scope: z.string().trim().max(500).default(''),
  durationDays: z.number().int().min(1).max(365).nullable().default(null),
});
export const companyConfigurationSchema = z
  .object({
    businessSummary: z.string().trim().max(2000),
    pricingPolicy: z.enum(['PENDING', 'QUOTE_REQUIRED', 'FIXED']),
    requiredCustomerData: z.string().trim().max(1000),
    handoffRules: z.string().trim().max(2000),
    catalogEntries: z.array(companyCatalogEntrySchema).max(20),
    configuratorRevision: z.number().int().min(0).max(2147483646).nullable().optional(),
  })
  .strict()
  .superRefine((configuration, context) => {
    const names = new Set<string>();
    configuration.catalogEntries.forEach((item, index) => {
      const name = item.name.toLocaleLowerCase('pt-BR');
      if (names.has(name))
        context.addIssue({
          code: 'custom',
          path: ['catalogEntries', index, 'name'],
          message: 'Serviço duplicado.',
        });
      names.add(name);
      if (
        item.priceCents !== null &&
        (configuration.pricingPolicy !== 'FIXED' || item.unit === 'UNSPECIFIED')
      )
        context.addIssue({
          code: 'custom',
          path: ['catalogEntries', index, 'priceCents'],
          message: 'Preço fixo exige política e base de cobrança definidas.',
        });
    });
  });
export type CompanyConfiguration = z.infer<typeof companyConfigurationSchema>;
