import { describe, it, expect } from 'vitest';
import { transform } from '../transformer.js';
import { syntheticEmail } from '../../../../../test/helpers.js';
const email = syntheticEmail();
const value = { email, created_at: '2026-12-18T00:00:00.000Z', updated_at: '2026-12-18T00:00:00.000Z' };
describe('transform', () => {
  it.each([
    [{ ...value, updated_at: '2026-12-18T00:00:00.001Z' }, email, 'skipped:update'],
    [value, '', 'skipped:no_allowlist_configured'],
    [value, ' , ', 'skipped:no_allowlist_configured'],
    [value, syntheticEmail('someone-else'), 'skipped:not_allowlisted'],
  ])('returns the correct skip without any external calls', (event, allowlist, skip) => {
    expect(transform(event, allowlist)).toEqual({ skip });
  });
  it('passes exact timestamp equality, including accepted same-timestamp update false positives', () => {
    const result = { recipient: { email: value.email, created_at: value.created_at } };
    expect(transform(value, ` ${email.toUpperCase()} `)).toEqual(result);
    // An actual update carrying equal timestamps cannot be distinguished by this heuristic.
    expect(transform({ ...value }, value.email)).toEqual(result);
  });
});
