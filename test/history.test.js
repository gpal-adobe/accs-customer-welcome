import { describe, it, expect, vi } from 'vitest';
import { eventParams, memoryStorage } from './helpers.js';
import { eventIdentity, customerKey, customerId, encodeCursor, decodeCursor } from '../src/commerce-extensibility-1/lib/identity.js';
import { historyRequest, readHistory } from '../src/commerce-extensibility-1/lib/history.js';
import { COLLECTIONS, deliveryStore, setupIndexes } from '../src/commerce-extensibility-1/lib/storage.js';

describe('identity and history boundary', () => {
  it('uses stable domain-separated pseudonyms across numeric/string identities and delivery attempts', () => {
    const params = eventParams();
    const original = eventIdentity(params, 12);
    expect(original.customerKey).toBe(customerKey(params, '12'));
    params.__ow_headers['x-adobe-delivery-id'] = 'another-delivery';
    expect(eventIdentity(params, 12)).toEqual(original);
    expect(original.attemptId).not.toBe(original.customerKey);
    params.__ow_headers['x-adobe-event-id'] = 'different-event';
    expect(eventIdentity(params, 12).attemptId).not.toBe(original.attemptId);
  });
  it.each([null, {}, [], -1, 0, '01', '1e3', '9007199254740992'])('rejects invalid scalar identity %s', value => {
    expect(() => customerId(value)).toThrow('invalid_customer_id');
  });
  it('rejects missing secrets, mismatched source metadata and metadata objects', () => {
    const params = eventParams();
    expect(() => eventIdentity({ ...params, WELCOME_KEY_SECRET: '' }, 12)).toThrow();
    expect(() => eventIdentity({ ...params, __ow_headers: { 'x-adobe-event-id': {} } }, 12)).toThrow();
    params.__ow_headers['x-adobe-provider'] = 'different-provider';
    expect(() => eventIdentity(params, 12)).toThrow('invalid_event_identity');
  });
  it.each([0, 51, -1, '20', {}, []])('rejects pagination limit %s', limit => {
    expect(() => historyRequest({ ...eventParams(), customerId: '12', limit })).toThrow();
  });
  it('rejects caller-supplied database filters', () => {
    expect(() => historyRequest({ ...eventParams(), customerId: { $ne: null } })).toThrow();
    expect(() => historyRequest({ ...eventParams(), customerId: 12, filter: { $where: 'anything' } })).toThrow();
  });
  it('authenticates cursors and binds them to the customer and secret', () => {
    const params = eventParams();
    const key = customerKey(params, 12);
    const cursor = encodeCursor(params, key, { _id: 'a'.repeat(64), eventAt: '2026-12-18T00:00:00.000Z' });
    expect(decodeCursor(params, key, cursor).id).toBe('a'.repeat(64));
    expect(() => decodeCursor(params, customerKey(params, 13), cursor)).toThrow();
    expect(() => decodeCursor(params, key, `${cursor.slice(0, -1)}${cursor.endsWith('a') ? 'b' : 'a'}`)).toThrow();
    expect(() => decodeCursor(params, key, {})).toThrow();
  });
  it('returns explicit empty history, pages newest first and does not repeat tied timestamps', async () => {
    const params = { ...eventParams(), customerId: '12', limit: 1 };
    const memory = memoryStorage();
    const request = historyRequest(params);
    expect(await readHistory(memory.db, params, request)).toEqual({ attempts: [], nextCursor: null });
    for (const id of ['a', 'b', 'c']) {
      await memory.db.collection(COLLECTIONS.history).insertOne({
        _id: id.repeat(64), customerKey: request.key, status: 'received',
        eventAt: '2026-12-18T00:00:00.000Z', receivedAt: '2026-12-18T01:00:00.000Z',
        email: 'must-not-be-returned', rawEvent: {},
      });
    }
    const page1 = await readHistory(memory.db, params, request);
    expect(page1.attempts[0].attemptId).toBe('c'.repeat(64));
    expect(page1.attempts[0].status).toBe('in_progress_or_uncertain');
    expect(page1.attempts[0]).not.toHaveProperty('email');
    const next = { ...params, cursor: page1.nextCursor };
    const page2 = await readHistory(memory.db, next, historyRequest(next));
    expect(page2.attempts[0].attemptId).toBe('b'.repeat(64));
  });
  it('does not turn a database read failure into no history', async () => {
    const memory = memoryStorage();
    memory.db.collection(COLLECTIONS.history).find.mockImplementation(() => { throw new Error('db failure'); });
    const params = { ...eventParams(), customerId: '12' };
    await expect(readHistory(memory.db, params, historyRequest(params))).rejects.toThrow('db failure');
  });
  it('fails on index conflicts rather than treating conflicting definitions as success', async () => {
    const memory = memoryStorage();
    await setupIndexes(memory.db);
    expect(memory.db.collection(COLLECTIONS.history).createIndex).toHaveBeenCalledWith(
      { customerKey: 1, eventAt: -1, _id: -1 }, { name: 'customer_event_desc' },
    );
    memory.db.collection(COLLECTIONS.claims).createIndex.mockRejectedValueOnce(new Error('index conflict'));
    await expect(setupIndexes(memory.db)).rejects.toThrow('index conflict');
  });
  it('treats a lost successful claim acknowledgement as fenced, without acquiring permission to send', async () => {
    const memory = memoryStorage();
    const claims = memory.db.collection(COLLECTIONS.claims);
    const insert = claims.insertOne.getMockImplementation();
    claims.insertOne.mockImplementationOnce(async row => { await insert(row); throw new Error('lost acknowledgement'); });
    const params = eventParams();
    const result = await deliveryStore(memory.db, memory.state).claim(eventIdentity(params, 12), params.data.value.created_at);
    expect(result).toEqual({ acquired: false, status: 'in_progress_or_uncertain' });
  });
});
