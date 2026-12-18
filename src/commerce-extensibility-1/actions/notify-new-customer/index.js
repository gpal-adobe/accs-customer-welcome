import { validate } from './validator.js';
import { transform } from './transformer.js';
import { resolveCaptureUrl } from './pre.js';
import { send } from './sender.js';
import { post } from './post.js';

export async function main(params) {
  const validation = validate(params);
  if (!validation.ok) return post({ kind: 'validation', reason: validation.error });
  const transformed = transform(validation.value, params?.LAB_CUSTOMER_ALLOWLIST);
  if (transformed.skip) return post({ kind: 'skip', reason: transformed.skip });
  let captureUrl;
  try {
    captureUrl = await resolveCaptureUrl(params);
  } catch {
    return post({ kind: 'configuration' });
  }
  try {
    const result = await send(captureUrl, transformed.recipient);
    return post({ kind: 'success', capture_id: result.capture_id });
  } catch {
    return post({ kind: 'sender' });
  }
}
