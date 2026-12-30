import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('@adobe/aio-commerce-lib-config', async importOriginal => ({
  ...await importOriginal(), initialize: vi.fn(), getConfigurationByKey: vi.fn(),
}));
vi.mock('#app.commerce.config', () => ({ default: { businessConfig: { schema: [{ name: 'welcome_webhook_url', default: 'https://aisenseapi.com/services/v1/webhook_capture' }] } } }));
import { initialize, getConfigurationByKey } from '@adobe/aio-commerce-lib-config';
import { resolveCaptureUrl } from '../pre.js';
const fallback = 'https://aisenseapi.com/services/v1/webhook_capture';
describe('resolveCaptureUrl', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  it('initializes each invocation and uses the schema default only if unset', async () => {
    getConfigurationByKey.mockResolvedValue({ config: null });
    const params = { action: 'synthetic' };
    expect(await resolveCaptureUrl(params)).toBe(fallback);
    expect(initialize).toHaveBeenCalledWith({ schema: [{ name: 'welcome_webhook_url', default: fallback }], params });
    expect(getConfigurationByKey).toHaveBeenCalledWith('welcome_webhook_url',
      { by: expect.objectContaining({ _tag: 'codeAndLevel', code: 'global', level: 'global' }) });
    expect(await resolveCaptureUrl(params)).toBe(fallback);
    expect(initialize).toHaveBeenCalledTimes(2);
  });
  it('uses a configured HTTPS override', async () => {
    getConfigurationByKey.mockResolvedValue({ config: { value: 'https://capture.example.test/start' } });
    expect(await resolveCaptureUrl({})).toBe('https://capture.example.test/start');
  });
  it.each(['initialize', 'getConfigurationByKey'])('does not fall back when %s fails', async method => {
    if (method === 'initialize') initialize.mockRejectedValueOnce(new Error('secret'));
    else getConfigurationByKey.mockRejectedValueOnce(new Error('secret'));
    await expect(resolveCaptureUrl({})).rejects.toThrow('configuration_error');
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('secret');
  });
  it('rejects non HTTPS configured values', async () => {
    getConfigurationByKey.mockResolvedValue({ config: { value: 'http://unsafe.example.test' } });
    await expect(resolveCaptureUrl({})).rejects.toThrow('configuration_error');
  });
});
