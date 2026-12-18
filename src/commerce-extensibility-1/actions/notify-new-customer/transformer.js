export function transform(value, allowlist) {
  // Best-effort signal only: an update at the same timestamp can be a false positive.
  // Exact string equality, not a parsed-time tolerance or a guaranteed creation flag.
  if (value.created_at !== value.updated_at) return { skip: 'skipped:update' };
  if (typeof allowlist !== 'string' || !allowlist.trim()) return { skip: 'skipped:no_allowlist_configured' };
  const allowed = new Set(allowlist.split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
  if (allowed.size === 0) return { skip: 'skipped:no_allowlist_configured' };
  if (!allowed.has(value.email.toLowerCase())) return { skip: 'skipped:not_allowlisted' };
  return { recipient: { email: value.email, created_at: value.created_at } };
}
