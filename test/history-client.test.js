import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHistory } from '../src/commerce-backend-ui-2/web-src/src/history-client.js';

const ims = { imsToken: 'test-token', imsOrgId: 'test-org' };
const url = 'https://runtime.example.test/history';
afterEach(() => vi.unstubAllGlobals());

describe('history request', () => {
  it('sends only the validated ID, cursor and limit with caller authorization', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ attempts: [], nextCursor: null }) });
    vi.stubGlobal('fetch', fetch);
    await fetchHistory(url, ims, '12', 'cursor');
    expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { authorization: 'Bearer test-token', 'x-gw-ims-org-id': 'test-org', 'content-type': 'application/json' },
      body: JSON.stringify({ customerId: '12', limit: 20, cursor: 'cursor' }),
    }));
  });
  it.each(['01', '1e2', {}, ['12']])('rejects invalid identity %s before fetching', async id => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(fetchHistory(url, ims, id)).rejects.toThrow('invalid_request');
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['http://runtime.example.test', 'https://user:password@runtime.example.test', 'https://runtime.example.test/#fragment'])(
    'rejects unsafe action URL %s', async target => {
      vi.stubGlobal('fetch', vi.fn());
      await expect(fetchHistory(target, ims, '12')).rejects.toThrow('invalid_action_url');
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it('does not turn a server failure into an empty result', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    await expect(fetchHistory(url, ims, '12')).rejects.toThrow('history_unavailable');
  });
  it('rejects unexpected history payloads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ attempts: [{}], nextCursor: null }) }));
    await expect(fetchHistory(url, ims, '12')).rejects.toThrow('invalid_history_response');
  });
});
