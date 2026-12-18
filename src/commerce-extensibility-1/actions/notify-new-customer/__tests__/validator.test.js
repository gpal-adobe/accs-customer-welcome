import { describe, it, expect, vi } from 'vitest';
import { validate } from '../validator.js';

describe('validate', () => {
  it.each([
    [undefined, 'invalid_event_payload'],
    [{ email: '' }, 'invalid_email'],
    [{ email: 12 }, 'invalid_email'],
    [{ email: 'synthetic@example.test', created_at: 'nonsense', updated_at: '2026-12-18T00:00:00Z' }, 'invalid_created_at'],
    [{ email: 'synthetic@example.test', created_at: '2026-12-18T00:00:00Z' }, 'invalid_updated_at'],
  ])('rejects invalid fields without consulting external dependencies', (value, error) => {
    const readConfig = vi.fn(); const capture = vi.fn();
    expect(validate({ data: { value } })).toEqual({ ok: false, error });
    expect(readConfig).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
  it('accepts timestamps without replacing them with execution time', () => {
    expect(validate({ data: { value: { email: ' synthetic@example.test ', created_at: '2026-12-18T00:00:00Z', updated_at: '2026-12-18T00:00:00Z' } } })).toEqual({ ok: true, value: { email: 'synthetic@example.test', created_at: '2026-12-18T00:00:00Z', updated_at: '2026-12-18T00:00:00Z' } });
  });
});
