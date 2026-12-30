import { vi } from 'vitest';

export function syntheticEmail(name = 'synthetic') {
  return [name, 'example.test'].join(String.fromCharCode(64));
}

export function eventParams() {
  const email = syntheticEmail();
  const created_at = '2026-12-18T00:00:00Z';
  return {
    WELCOME_DELIVERY_ENABLED: 'true', WELCOME_DB_REGION: 'amer',
    WELCOME_KEY_SECRET: 'test-only-key-material-'.repeat(3), WELCOME_TENANT: 'synthetic-tenant',
    WELCOME_EVENT_PROVIDER: 'test-provider', WELCOME_EVENT_CODE: 'test.customer.saved',
    LAB_CUSTOMER_ALLOWLIST: email,
    event_id: 'test-event-1', id: 'publisher-id-1', source: 'test-provider', type: 'test.customer.saved',
    data: { value: { id: 12, email, created_at, updated_at: created_at } },
  };
}

export function memoryStorage() {
  const records = new Map();
  const collections = new Map();
  function match(row, filter) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === '$or') return value.some(item => match(row, item));
      if (value && typeof value === 'object') {
        if ('$in' in value) return value.$in.includes(row[key]);
        if ('$lt' in value) return row[key] < value.$lt;
      }
      return row[key] === value;
    });
  }
  const db = {
    close: vi.fn().mockResolvedValue(undefined),
    collection(name) {
      if (!collections.has(name)) {
        const data = new Map();
        records.set(name, data);
        const collection = {
          insertOne: vi.fn(async row => {
            if (data.has(row._id)) throw new Error('duplicate');
            data.set(row._id, structuredClone(row));
          }),
          // Matches the live Database client, which throws instead of returning null.
          findOne: vi.fn(async filter => {
            const found = [...data.values()].find(row => match(row, filter));
            if (!found) throw new Error('Document not found');
            return found;
          }),
          createIndex: vi.fn().mockResolvedValue('index'),
          find: vi.fn(filter => {
            let rows = [...data.values()].filter(row => match(row, filter));
            const cursor = {
              sort: vi.fn(order => {
                rows.sort((a, b) => {
                  for (const [key, direction] of Object.entries(order)) {
                    if (a[key] !== b[key]) return (a[key] < b[key] ? -1 : 1) * direction;
                  }
                  return 0;
                });
                return cursor;
              }),
              limit: vi.fn(limit => { rows = rows.slice(0, limit); return cursor; }),
              toArray: vi.fn(async () => structuredClone(rows)),
            };
            return cursor;
          }),
        };
        collections.set(name, collection);
      }
      return collections.get(name);
    },
  };
  const values = new Map();
  const state = { put: vi.fn(async (key, value) => { values.set(key, JSON.parse(value)); }) };
  return { db, state, records, values };
}
