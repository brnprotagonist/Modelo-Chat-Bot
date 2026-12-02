import { z } from 'zod';
import { catalogEntrySchema } from './assistant-catalog.js';

/**
 * Política comercial respondida no Meu Assistente. Cada pergunta tem seu
 * próprio objeto; `null` é pergunta em aberto. O desconto é percentual à vista
 * no Pix, o parcelamento é no cartão (2 a 24 vezes) e o sinal é percentual.
 */
export const discountPolicySchema = z
  .object({
    offered: z.boolean(),
    maxPercentPix: z.number().int().min(1).max(100).nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.offered && value.maxPercentPix === null)
      context.addIssue({
        code: 'custom',
        path: ['maxPercentPix'],
        message: 'Informe o desconto máximo à vista no Pix.',
      });
    if (!value.offered && value.maxPercentPix !== null)
      context.addIssue({
        code: 'custom',
        path: ['maxPercentPix'],
        message: 'Sem desconto, o percentual fica vazio.',
      });
  });
export const installmentsPolicySchema = z
  .object({
    offered: z.boolean(),
    maxInstallments: z.number().int().min(2).max(24).nullable(),
    withInterest: z.boolean().nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.offered && value.maxInstallments === null)
      context.addIssue({
        code: 'custom',
        path: ['maxInstallments'],
        message: 'Informe o número máximo de parcelas.',
      });
    if (!value.offered && (value.maxInstallments !== null || value.withInterest !== null))
      context.addIssue({
        code: 'custom',
        path: ['maxInstallments'],
        message: 'Sem parcelamento, as parcelas ficam vazias.',
      });
  });
export const depositPolicySchema = z
  .object({
    required: z.boolean(),
    percent: z.number().int().min(1).max(100).nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.required && value.percent === null)
      context.addIssue({
        code: 'custom',
        path: ['percent'],
        message: 'Informe o percentual do sinal.',
      });
    if (!value.required && value.percent !== null)
      context.addIssue({
        code: 'custom',
        path: ['percent'],
        message: 'Sem sinal, o percentual fica vazio.',
      });
  });
export const commercialPolicySchema = z
  .object({
    discount: discountPolicySchema.nullable().default(null),
    installments: installmentsPolicySchema.nullable().default(null),
    deposit: depositPolicySchema.nullable().default(null),
  })
  .strict();
export type CommercialPolicy = z.infer<typeof commercialPolicySchema>;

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
    commercialPolicy: commercialPolicySchema.nullable().optional(),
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
