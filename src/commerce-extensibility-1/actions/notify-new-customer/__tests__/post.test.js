import { describe, it, expect } from 'vitest';
import { post } from '../post.js';
import { syntheticEmail } from '../../../../../test/helpers.js';
describe('post', () => {
  it('shapes success, skip and explicit failures without customer data', () => {
    expect(post({ kind: 'success', capture_id: 'id-1', email: syntheticEmail() })).toEqual({ statusCode: 200, body: { status: 'sent', capture_id: 'id-1' } });
    expect(post({ kind: 'skip', reason: 'skipped:update' }).body.status).toBe('skipped:update');
    expect(post({ kind: 'validation', reason: 'invalid_email' }).statusCode).toBe(400);
    expect(post({ kind: 'configuration' }).statusCode).toBe(500);
    expect(post({ kind: 'sender' }).statusCode).toBe(502);
  });
});
