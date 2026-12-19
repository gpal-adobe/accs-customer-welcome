export function validateCustomerId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

export async function fetchHistory(url, ims, customerId, cursor, signal) {
  if (!validateCustomerId(customerId) || !ims?.imsToken || !ims?.imsOrgId) throw new Error('invalid_request');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error('invalid_action_url');
  const response = await fetch(parsed.href, {
    method: 'POST', credentials: 'omit', redirect: 'error', signal,
    headers: {
      authorization: `Bearer ${ims.imsToken}`, 'x-gw-ims-org-id': ims.imsOrgId, 'content-type': 'application/json',
    },
    body: JSON.stringify({ customerId, limit: 20, ...(cursor ? { cursor } : {}) }),
  });
  if (!response.ok) throw new Error('history_unavailable');
  const result = await response.json();
  if (!result || !Array.isArray(result.attempts) || result.attempts.length > 20 ||
      (result.nextCursor !== null && typeof result.nextCursor !== 'string')) throw new Error('invalid_history_response');
  for (const attempt of result.attempts) {
    if (!attempt || typeof attempt.attemptId !== 'string' || !/^[a-f0-9]{64}$/.test(attempt.attemptId) ||
        !['delivered', 'failed', 'uncertain', 'in_progress_or_uncertain'].includes(attempt.status) ||
        !Number.isFinite(Date.parse(attempt.eventAt))) throw new Error('invalid_history_response');
  }
  return result;
}
