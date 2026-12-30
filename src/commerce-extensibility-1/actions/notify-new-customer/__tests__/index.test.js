import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('../pre.js', () => ({ resolveCaptureUrl: vi.fn() }));
vi.mock('../sender.js', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, send: vi.fn() };
});
vi.mock('../../../lib/storage.js', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, openDeliveryStore: vi.fn() };
});
import { main } from '../index.js';
import { resolveCaptureUrl } from '../pre.js';
import { send, DeliveryError } from '../sender.js';
import { openDeliveryStore, deliveryStore, COLLECTIONS } from '../../../lib/storage.js';
import { eventParams, memoryStorage, syntheticEmail } from '../../../../../test/helpers.js';

describe('main durable delivery boundary', () => {
  let memory;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    memory = memoryStorage();
    openDeliveryStore.mockImplementation(async () => deliveryStore(memory.db, memory.state));
    resolveCaptureUrl.mockResolvedValue('https://capture.example.test/new');
    send.mockResolvedValue({ capture_id: 'id-1' });
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(['allowlist', 'update', 'recipient', 'disabled'])('gates all I/O for %s', async mode => {
    const params = eventParams();
    if (mode === 'allowlist') params.LAB_CUSTOMER_ALLOWLIST = '';
    if (mode === 'update') params.data.value.updated_at = '2026-12-18T00:01:00Z';
    if (mode === 'recipient') params.LAB_CUSTOMER_ALLOWLIST = syntheticEmail('other');
    if (mode === 'disabled') params.WELCOME_DELIVERY_ENABLED = '';
    expect((await main(params)).body.status).toMatch(/^skipped:/);
    expect(resolveCaptureUrl).not.toHaveBeenCalled();
    expect(openDeliveryStore).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects invalid fields or metadata without storage or network', async () => {
    const params = eventParams();
    params.data.value.id = {};
    expect((await main(params)).statusCode).toBe(400);
    const noEventId = eventParams();
    delete noEventId.event_id;
    expect((await main(noEventId)).body.status).toBe('identity_failure');
    expect(send).not.toHaveBeenCalled();
    expect(openDeliveryStore).not.toHaveBeenCalled();
  });
  it('skips the save event Commerce emits before the customer has an ID', async () => {
    const params = eventParams();
    delete params.data.value.id;
    expect(await main(params)).toMatchObject({ statusCode: 200, body: { status: 'skipped:no_customer_id' } });
    expect(openDeliveryStore).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('names the received event source on a mismatch without logging the event or its ID', async () => {
    const params = eventParams();
    params.source = 'other-provider';
    params.type = 'unsafe value\n';
    expect((await main(params)).body).toEqual({ status: 'identity_failure',
      received: { eventIdPresent: true, provider: 'other-provider', eventCode: null } });
    expect(console.error).toHaveBeenCalledWith({ phase: 'identity', errorCategory: 'identity_failure',
      eventIdPresent: true, provider: 'other-provider', eventCode: null });
    const logged = JSON.stringify(console.error.mock.calls);
    expect(logged).not.toContain('test-event-1');
    expect(logged).not.toContain(params.data.value.email);
  });
  it('sends once on concurrent duplicate events and once across distinct customer events', async () => {
    const params = eventParams();
    const results = await Promise.all([main(params), main(params)]);
    expect(results.filter(result => result.body.status === 'sent')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    const otherEvent = eventParams();
    otherEvent.event_id = 'another-event';
    expect((await main(otherEvent)).body.status).toBe('skipped:delivered');
    expect(send).toHaveBeenCalledTimes(1);
    expect(memory.records.get(COLLECTIONS.claims).size).toBe(1);
    expect(memory.records.get(COLLECTIONS.history).size).toBe(1);
    expect(memory.records.get(COLLECTIONS.outcomes).size).toBe(1);
    expect(memory.values.size).toBe(1);
  });
  it('records an uncertain timeout and suppresses every subsequent delivery', async () => {
    send.mockRejectedValueOnce(new DeliveryError('update_failure', 'partial-1'));
    expect((await main(eventParams())).body).toEqual({ status: 'delivery_uncertain', retryable: false });
    expect((await main(eventParams())).body.status).toBe('skipped:uncertain');
    expect(send).toHaveBeenCalledTimes(1);
    const outcome = [...memory.records.get(COLLECTIONS.outcomes).values()][0];
    expect(outcome).toMatchObject({ status: 'uncertain', captureId: 'partial-1' });
  });
  it('fails closed on configuration, database and pre-send State failures', async () => {
    resolveCaptureUrl.mockRejectedValueOnce(new Error('private-error'));
    expect((await main(eventParams())).statusCode).toBe(500);
    openDeliveryStore.mockRejectedValueOnce(new Error('private-error'));
    expect((await main(eventParams())).statusCode).toBe(503);
    memory.state.put.mockRejectedValueOnce(new Error('private-error'));
    expect((await main(eventParams())).statusCode).toBe(503);
    expect((await main(eventParams())).body.status).toBe('skipped:in_progress_or_uncertain');
    expect(send).not.toHaveBeenCalled();
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('private-error');
  });
  it('never resends after successful send followed by an outcome write failure', async () => {
    memory.db.collection(COLLECTIONS.outcomes).insertOne.mockRejectedValueOnce(new Error('disk'));
    expect((await main(eventParams())).statusCode).toBe(503);
    expect((await main(eventParams())).body.status).toBe('skipped:in_progress_or_uncertain');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('repairs a failed terminal State projection without a second send', async () => {
    memory.state.put.mockImplementationOnce(async () => {}).mockRejectedValueOnce(new Error('state'));
    expect((await main(eventParams())).statusCode).toBe(503);
    expect((await main(eventParams())).body.status).toBe('skipped:delivered');
    expect(send).toHaveBeenCalledTimes(1);
    expect([...memory.values.values()][0].status).toBe('delivered');
  });
  it('stores no recipient, raw identity, raw event, tokens or exception messages', async () => {
    const params = eventParams();
    await main(params);
    const persisted = JSON.stringify([...memory.records.values()].map(rows => [...rows.values()]));
    expect(persisted).not.toContain(params.data.value.email);
    expect(persisted).not.toMatch(/"email"|"id"|"data"|"token"|"authorization"/);
    expect(JSON.stringify(console.error.mock.calls)).not.toContain(params.WELCOME_KEY_SECRET);
  });
});
