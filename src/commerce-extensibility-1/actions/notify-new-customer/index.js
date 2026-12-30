import { validate } from './validator.js';
import { transform } from './transformer.js';
import { resolveCaptureUrl } from './pre.js';
import { send } from './sender.js';
import { post } from './post.js';
import { eventIdentity, eventMetadataStatus } from '../../lib/identity.js';
import { openDeliveryStore } from '../../lib/storage.js';
import { DeliveryError } from './sender.js';

export async function main(params) {
  const validation = validate(params);
  if (validation.skip) return post({ kind: 'skip', reason: validation.skip });
  if (!validation.ok) return post({ kind: 'validation', reason: validation.error });
  const transformed = transform(validation.value, params?.LAB_CUSTOMER_ALLOWLIST);
  if (transformed.skip) return post({ kind: 'skip', reason: transformed.skip });
  if (params.WELCOME_DELIVERY_ENABLED !== 'true') return post({ kind: 'skip', reason: 'skipped:delivery_disabled' });
  let identity;
  try {
    identity = eventIdentity(params, validation.value.id);
  } catch {
    const received = eventMetadataStatus(params);
    console.error({ phase: 'identity', errorCategory: 'identity_failure', ...received });
    return post({ kind: 'identity', received });
  }
  let captureUrl;
  try {
    captureUrl = await resolveCaptureUrl(params);
  } catch {
    return post({ kind: 'configuration' });
  }
  let store;
  let result;
  try {
    store = await openDeliveryStore(params);
    const claim = await store.claim(identity, validation.value.created_at);
    if (!claim.acquired) return post({ kind: 'skip', reason: `skipped:${claim.status}` });
    let outcome;
    try {
      result = await send(captureUrl, transformed.recipient);
      outcome = { status: 'delivered', errorCategory: 'none', captureId: result.capture_id };
    } catch (error) {
      outcome = error instanceof DeliveryError ? {
        status: 'uncertain', errorCategory: error.category,
        ...(error.captureId ? { captureId: error.captureId } : {}),
      } : { status: 'uncertain', errorCategory: 'upstream_failure' };
    }
    await store.complete(claim.record, outcome);
    return outcome.status === 'delivered'
      ? post({ kind: 'success', capture_id: result.capture_id })
      : post({ kind: 'sender' });
  } catch {
    console.error({ phase: 'delivery', errorCategory: 'storage_failure' });
    return post({ kind: 'storage' });
  } finally {
    if (store) {
      try { await store.close(); } catch {
        console.error({ phase: 'delivery_close', errorCategory: 'storage_failure' });
        return post({ kind: 'storage' });
      }
    }
  }
}
