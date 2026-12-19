function safeUpdateUrl(raw, origin) {
  if (typeof raw !== 'string') throw new Error('invalid_capture_response');
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.hash) {
    throw new Error('invalid_capture_response');
  }
  return url.href;
}

export class DeliveryError extends Error {
  constructor(category, captureId) {
    super('sender_error');
    this.category = category;
    this.captureId = captureId;
  }
}

export async function send(captureUrl, recipient) {
  const origin = new URL(captureUrl).origin;
  let captureId;
  let category = 'capture_failure';
  try {
    // Redirects are never followed: both response URLs and HTTP redirects are untrusted.
    const capture = await fetch(captureUrl, {
      method: 'POST', body: '', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(5000),
    });
    if (!capture.ok || capture.type === 'opaqueredirect') throw new Error('capture_request_failed');
    const result = await capture.json();
    if (!result || typeof result.capture_id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(result.capture_id)) {
      throw new Error('invalid_capture_response');
    }
    captureId = result.capture_id;
    category = 'invalid_capture_response';
    const updateUrl = safeUpdateUrl(result.update_url, origin);
    category = 'update_failure';
    const updated = await fetch(updateUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: recipient.email, created_at: recipient.created_at }),
      redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
    });
    if (!updated.ok || updated.type === 'opaqueredirect') throw new Error('capture_update_failed');
    return { capture_id: result.capture_id };
  } catch {
    console.error({ phase: 'sender', errorCategory: category });
    throw new DeliveryError(category, captureId);
  }
}
