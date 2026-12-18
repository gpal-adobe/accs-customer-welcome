function safeUpdateUrl(raw, origin) {
  if (typeof raw !== 'string') throw new Error('invalid_capture_response');
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.hash) {
    throw new Error('invalid_capture_response');
  }
  return url.href;
}

export async function send(captureUrl, recipient) {
  const origin = new URL(captureUrl).origin;
  try {
    // Redirects are never followed: both response URLs and HTTP redirects are untrusted.
    const capture = await fetch(captureUrl, {
      method: 'POST', body: '', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(5000),
    });
    if (!capture.ok || capture.type === 'opaqueredirect') throw new Error('capture_request_failed');
    const result = await capture.json();
    if (!result || typeof result.capture_id !== 'string' || !result.capture_id.trim()) {
      throw new Error('invalid_capture_response');
    }
    const updateUrl = safeUpdateUrl(result.update_url, origin);
    const updated = await fetch(updateUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: recipient.email, created_at: recipient.created_at }),
      redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
    });
    if (!updated.ok || updated.type === 'opaqueredirect') throw new Error('capture_update_failed');
    return { capture_id: result.capture_id };
  } catch (error) {
    console.error({ phase: 'sender', errorType: error instanceof Error ? error.name : 'UnknownError' });
    throw new Error('sender_error');
  }
}
