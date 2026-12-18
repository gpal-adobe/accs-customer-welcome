import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('../pre.js', () => ({ resolveCaptureUrl: vi.fn() }));
vi.mock('../sender.js', () => ({ send: vi.fn() }));
import { main } from '../index.js';
import { resolveCaptureUrl } from '../pre.js';
import { send } from '../sender.js';
const email = 'synthetic@example.test';
const created_at = '2026-12-18T00:00:00Z';
const params = { LAB_CUSTOMER_ALLOWLIST: email, data: { value: { email, created_at, updated_at: created_at } } };
describe('main', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());
  it.each([
    [{ ...params, LAB_CUSTOMER_ALLOWLIST: '' }, 'skipped:no_allowlist_configured'],
    [{ ...params, data: { value: { ...params.data.value, updated_at: '2026-12-18T00:00:00.001Z' } } }, 'skipped:update'],
    [{ ...params, LAB_CUSTOMER_ALLOWLIST: 'another@example.test' }, 'skipped:not_allowlisted'],
  ])('gates configuration and network on skip', async (input, reason) => {
    expect((await main(input)).body.status).toBe(reason);
    expect(resolveCaptureUrl).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it('rejects invalid payload without contacting other services', async () => {
    expect((await main({ data: { value: {} } })).statusCode).toBe(400);
    expect(resolveCaptureUrl).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it('sends a single attempt after config and does not log the email or secrets', async () => {
    resolveCaptureUrl.mockResolvedValue('https://capture.example.test/new');
    send.mockResolvedValue({ capture_id: 'id-1' });
    expect(await main(params)).toEqual({ statusCode: 200, body: { status: 'sent', capture_id: 'id-1' } });
    expect(resolveCaptureUrl).toHaveBeenCalledTimes(1); expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('https://capture.example.test/new', { email, created_at });
    expect(JSON.stringify([console.log.mock.calls, console.error.mock.calls])).not.toMatch(/synthetic@example.test|credential|token/i);
  });
  it('returns an explicit failure with no retry on config or sender exceptions', async () => {
    resolveCaptureUrl.mockRejectedValueOnce(new Error('secret'));
    expect((await main(params)).statusCode).toBe(500);
    expect(send).not.toHaveBeenCalled();
    resolveCaptureUrl.mockResolvedValueOnce('https://capture.example.test/new');
    send.mockRejectedValueOnce(new Error('secret'));
    expect((await main(params)).statusCode).toBe(502);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('secret');
  });
});
