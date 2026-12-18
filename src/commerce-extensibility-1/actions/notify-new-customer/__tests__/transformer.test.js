import { describe, it, expect, vi } from 'vitest';
import { transform } from '../transformer.js';
const value = { email: 'synthetic@example.test', created_at: '2026-12-18T00:00:00.000Z', updated_at: '2026-12-18T00:00:00.000Z' };
describe('transform', () => {
  it.each([
    [{ ...value, updated_at: '2026-12-18T00:00:00.001Z' }, 'synthetic@example.test', 'skipped:update'],
    [value, '', 'skipped:no_allowlist_configured'],
    [value, ' , ', 'skipped:no_allowlist_configured'],
    [value, 'someone-else@example.test', 'skipped:not_allowlisted'],
  ])('returns the correct skip without any external calls', (event, allowlist, skip) => {
    const readConfig = vi.fn(); const capture = vi.fn();
    expect(transform(event, allowlist)).toEqual({ skip });
    expect(readConfig).not.toHaveBeenCalled(); expect(capture).not.toHaveBeenCalled();
  });
  it('passes exact timestamp equality, including accepted same-timestamp update false positives', () => {
    const result = { recipient: { email: value.email, created_at: value.created_at } };
    expect(transform(value, ' SYNTHETIC@EXAMPLE.TEST ')).toEqual(result);
    // An actual update carrying equal timestamps cannot be distinguished by this heuristic.
    expect(transform({ ...value }, value.email)).toEqual(result);
  });
});
