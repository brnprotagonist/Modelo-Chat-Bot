import { checkCommercialValues, quantityMention } from '../apps/api/src/sales/price-authorization.js';
import type { ContextPack } from '../apps/api/src/sales/contracts.js';

const context = {
  approved_catalog: [
    { kind: 'SERVICE', name: 'Treinamento', priceCents: 15000, unit: 'COURSE', durationDays: 1 },
  ],
  approved_quote: {
    amountCents: 120000,
    conditions: null,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    item: 'pgr',
    quantity: '50',
  },
  quote_state: { status: 'SENT' },
} as unknown as ContextPack;

for (const text of [
  'O laudo fica em R$ 1.200,00.',
  'O PGR fica em R$ 1.200,00.',
  'O PGR está em R$ 1.200,00.',
  'Consigo em 3x de R$ 400,00.',
]) {
  console.log(text, checkCommercialValues(text, context, false));
}
console.log('quantity', quantityMention('Para 100 funcionários,'));
