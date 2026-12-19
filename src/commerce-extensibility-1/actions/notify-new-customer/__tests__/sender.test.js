import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { send } from '../sender.js';
import { syntheticEmail } from '../../../../../test/helpers.js';
const capture = 'https://capture.example.test/new';
const recipient = { email: syntheticEmail(), created_at: '2026-12-18T00:00:00Z' };
const response = (body, ok = true) => ({ ok, json: async () => body });
describe('send', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.stubGlobal('fetch', vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it('sends exactly two credential-free POSTs and returns capture_id', async () => {
    fetch.mockResolvedValueOnce(response({ capture_id: 'capture-1', update_url: 'https://capture.example.test/update/1' })).mockResolvedValueOnce(response({}));
    expect(await send(capture, recipient)).toEqual({ capture_id: 'capture-1' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe(capture);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '', redirect: 'manual', credentials: 'omit' });
    expect(fetch.mock.calls[1][0]).toBe('https://capture.example.test/update/1');
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body: JSON.stringify(recipient), redirect: 'manual', credentials: 'omit' });
  });
  it.each([
    [{ update_url: 'https://capture.example.test/update' }, 'missing id'],
    [{ capture_id: 'id' }, 'missing url'],
    [{ capture_id: 'id', update_url: 'http://capture.example.test/update' }, 'HTTP url'],
    [{ capture_id: 'id', update_url: 'https://elsewhere.example.test/update' }, 'cross origin'],
  ])('rejects %s without a second POST', async (payload) => {
    fetch.mockResolvedValueOnce(response(payload));
    await expect(send(capture, recipient)).rejects.toThrow('sender_error');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not follow HTTP redirects or retry transient errors', async () => {
    fetch.mockResolvedValueOnce({ ok: false, status: 302 });
    await expect(send(capture, recipient)).rejects.toThrow('sender_error');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].redirect).toBe('manual');
  });
  it('retains only the capture ID after an ambiguous second POST timeout', async () => {
    fetch.mockResolvedValueOnce(response({ capture_id: 'partial-1', update_url: 'https://capture.example.test/update/1' }))
      .mockRejectedValueOnce(new Error(recipient.email));
    await expect(send(capture, recipient)).rejects.toMatchObject({
      message: 'sender_error', category: 'update_failure', captureId: 'partial-1',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(console.error.mock.calls)).not.toContain(recipient.email);
  });
});
