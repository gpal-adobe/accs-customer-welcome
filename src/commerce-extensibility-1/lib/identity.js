import { createHmac, timingSafeEqual } from 'node:crypto';

const digestPattern = /^[a-f0-9]{64}$/;
const metadataPattern = /^[A-Za-z0-9:_.@/-]{1,256}$/;

export function customerId(value) {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^[1-9]\d{0,15}$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new Error('invalid_customer_id');
  }
  return text;
}

export function identityConfig(params) {
  const { WELCOME_KEY_SECRET: secret, WELCOME_TENANT: tenant } = params;
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32 ||
      typeof tenant !== 'string' || !metadataPattern.test(tenant)) {
    throw new Error('identity_configuration_failure');
  }
  return { secret, tenant };
}

function hmac(secret, values) {
  return createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
}

export function customerKey(params, id) {
  const { secret, tenant } = identityConfig(params);
  return hmac(secret, ['customer:v1', tenant, customerId(id)]);
}

export function eventIdentity(params, id) {
  const { secret, tenant } = identityConfig(params);
  const headers = params.__ow_headers;
  const eventId = headers?.['x-adobe-event-id'];
  const provider = headers?.['x-adobe-provider'];
  const eventCode = headers?.['x-adobe-event-code'];
  if (typeof params.WELCOME_EVENT_PROVIDER !== 'string' || !metadataPattern.test(params.WELCOME_EVENT_PROVIDER) ||
      typeof params.WELCOME_EVENT_CODE !== 'string' || !metadataPattern.test(params.WELCOME_EVENT_CODE)) {
    throw new Error('event_configuration_failure');
  }
  if (typeof eventId !== 'string' || !metadataPattern.test(eventId) ||
      provider !== params.WELCOME_EVENT_PROVIDER || eventCode !== params.WELCOME_EVENT_CODE) {
    throw new Error('invalid_event_identity');
  }
  const key = customerKey(params, id);
  return { customerKey: key, attemptId: hmac(secret, ['attempt:v1', tenant, provider, eventCode, eventId, key]) };
}

/** Names the event source seen on a mismatch, so configuration can be corrected without logging payloads. */
export function eventMetadataStatus(params) {
  const headers = params.__ow_headers;
  const safe = value => typeof value === 'string' && metadataPattern.test(value) ? value : null;
  return {
    eventIdPresent: safe(headers?.['x-adobe-event-id']) !== null,
    provider: safe(headers?.['x-adobe-provider']),
    eventCode: safe(headers?.['x-adobe-event-code']),
  };
}

export function encodeCursor(params, key, record) {
  const { secret } = identityConfig(params);
  const payload = Buffer.from(JSON.stringify({ v: 1, key, time: record.eventAt, id: record._id })).toString('base64url');
  return `${payload}.${hmac(secret, ['cursor:v1', payload])}`;
}

export function decodeCursor(params, key, cursor) {
  if (typeof cursor !== 'string' || cursor.length > 1024 || !/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(cursor)) {
    throw new Error('invalid_cursor');
  }
  const { secret } = identityConfig(params);
  const [payload, signature] = cursor.split('.');
  const expected = hmac(secret, ['cursor:v1', payload]);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new Error('invalid_cursor');
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (data.v !== 1 || data.key !== key || !digestPattern.test(data.id) ||
      typeof data.time !== 'string' || !Number.isFinite(Date.parse(data.time)) ||
      new Date(data.time).toISOString() !== data.time) throw new Error('invalid_cursor');
  return { time: data.time, id: data.id };
}
