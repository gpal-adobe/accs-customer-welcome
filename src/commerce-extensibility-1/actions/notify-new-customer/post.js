export function post(outcome) {
  switch (outcome.kind) {
    case 'validation': return { statusCode: 400, body: { status: 'validation_failure', reason: outcome.reason } };
    case 'skip': return { statusCode: 200, body: { status: outcome.reason } };
    case 'success': return { statusCode: 200, body: { status: 'sent', capture_id: outcome.capture_id } };
    case 'configuration': return { statusCode: 500, body: { status: 'configuration_failure' } };
    case 'identity': return { statusCode: 400, body: { status: 'identity_failure', received: outcome.received } };
    case 'storage': return { statusCode: 503, body: { status: 'storage_failure' } };
    default: return { statusCode: 502, body: { status: 'delivery_uncertain', retryable: false } };
  }
}
