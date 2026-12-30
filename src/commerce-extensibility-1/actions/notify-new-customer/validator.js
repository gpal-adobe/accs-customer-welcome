import { customerId } from '../../lib/identity.js';

export function validate(params) {
  const value = params?.data?.value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'invalid_event_payload' };
  }
  if (typeof value.email !== 'string' || !value.email.trim()) {
    return { ok: false, error: 'invalid_email' };
  }
  for (const field of ['created_at', 'updated_at']) {
    if (typeof value[field] !== 'string' || !value[field].trim() || !Number.isFinite(Date.parse(value[field]))) {
      return { ok: false, error: `invalid_${field}` };
    }
  }
  // Commerce also emits this event before the new customer has an ID; a second event carries it.
  if (value.id === undefined || value.id === null) return { ok: false, skip: 'skipped:no_customer_id' };
  try {
    customerId(value.id);
  } catch {
    return { ok: false, error: 'invalid_customer_id' };
  }
  return { ok: true, value: { id: value.id, email: value.email.trim(), created_at: value.created_at, updated_at: value.updated_at } };
}
