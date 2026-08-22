import { describe, expect, it } from 'vitest';
import { businessIdSchema, businessRoleSchema } from '../src/business.js';

describe('business contracts', () => {
  it('accepts UUID business ids', () => {
    expect(businessIdSchema.parse('9b9885c2-13dd-4d06-9acd-6cf2a7791d53')).toBeTruthy();
  });

  it('rejects unsupported roles', () => {
    expect(() => businessRoleSchema.parse('superuser')).toThrow();
  });
});
