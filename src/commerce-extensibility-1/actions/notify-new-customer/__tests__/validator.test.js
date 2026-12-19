import { describe, it, expect } from 'vitest';
import { validate } from '../validator.js';
import { syntheticEmail } from '../../../../../test/helpers.js';
const email = syntheticEmail();

describe('validate', () => {
  it.each([
    [undefined, 'invalid_event_payload'],
    [{ email: '' }, 'invalid_email'],
    [{ email: 12 }, 'invalid_email'],
    [{ email, created_at: 'nonsense', updated_at: '2026-12-18T00:00:00Z' }, 'invalid_created_at'],
    [{ email, created_at: '2026-12-18T00:00:00Z' }, 'invalid_updated_at'],
    [{ email, created_at: '2026-12-18T00:00:00Z', updated_at: '2026-12-18T00:00:00Z', id: {} }, 'invalid_customer_id'],
  ])('rejects invalid fields without consulting external dependencies', (value, error) => {
    expect(validate({ data: { value } })).toEqual({ ok: false, error });
  });
  it('accepts timestamps without replacing them with execution time', () => {
    expect(validate({ data: { value: { id: 12, email: ` ${email} `, created_at: '2026-12-18T00:00:00Z', updated_at: '2026-12-18T00:00:00Z' } } })).toEqual({ ok: true, value: { id: 12, email, created_at: '2026-12-18T00:00:00Z', updated_at: '2026-12-18T00:00:00Z' } });
  });
});
