import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('@adobe/aio-commerce-lib-app', () => ({ getCommerceClient: vi.fn() }));
vi.mock('@adobe/aio-commerce-sdk/auth', () => ({ forwardImsAuthProviderFromRequest: vi.fn() }));
vi.mock('@adobe/aio-commerce-lib-admin-ui/api', async importOriginal => ({
  ...await importOriginal(), getAdminUiPermissionClient: vi.fn(),
}));
vi.mock('../src/commerce-extensibility-1/lib/storage.js', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, openDatabase: vi.fn() };
});
import { getCommerceClient } from '@adobe/aio-commerce-lib-app';
import { forwardImsAuthProviderFromRequest } from '@adobe/aio-commerce-sdk/auth';
import { getAdminUiPermissionClient } from '@adobe/aio-commerce-lib-admin-ui/api';
import { openDatabase, COLLECTIONS } from '../src/commerce-extensibility-1/lib/storage.js';
import { main } from '../src/commerce-backend-ui-2/actions/delivery-history/index.js';
import { eventParams, memoryStorage } from './helpers.js';

describe('protected history action', () => {
  let memory;
  let requirePermission;
  const input = () => ({
    ...eventParams(), __ow_method: 'post', customerId: '12', WELCOME_IMS_ORG_ID: 'test-org',
    __ow_headers: { authorization: 'Bearer test-token', 'x-gw-ims-org-id': 'test-org' },
  });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    memory = memoryStorage();
    openDatabase.mockResolvedValue(memory.db);
    getCommerceClient.mockResolvedValue({});
    forwardImsAuthProviderFromRequest.mockReturnValue({});
    requirePermission = vi.fn().mockResolvedValue(undefined);
    getAdminUiPermissionClient.mockReturnValue({ require: requirePermission });
  });
  afterEach(() => vi.restoreAllMocks());
  it('checks caller permissions before querying, and returns explicit no-history success', async () => {
    expect(await main(input())).toMatchObject({ statusCode: 200, body: { attempts: [], nextCursor: null } });
    expect(requirePermission).toHaveBeenCalledTimes(1);
    expect(forwardImsAuthProviderFromRequest).toHaveBeenCalledWith(input());
    expect(memory.db.close).toHaveBeenCalledTimes(1);
  });
  it.each(['missing', 'wrong-org', 'method', 'id', 'filter'])('rejects invalid %s before storage', async mode => {
    const params = input();
    if (mode === 'missing') delete params.__ow_headers.authorization;
    if (mode === 'wrong-org') params.__ow_headers['x-gw-ims-org-id'] = 'wrong';
    if (mode === 'method') params.__ow_method = 'get';
    if (mode === 'id') params.customerId = { $ne: null };
    if (mode === 'filter') params.filter = { $ne: null };
    expect((await main(params)).statusCode).toBeGreaterThanOrEqual(400);
    expect(openDatabase).not.toHaveBeenCalled();
  });
  it.each([[true, 200], [false, 403]])('follows the live permission contract when the menu grant is %s', async (granted, statusCode) => {
    const actual = await vi.importActual('@adobe/aio-commerce-lib-admin-ui/api');
    getAdminUiPermissionClient.mockImplementation(actual.getAdminUiPermissionClient);
    const menu = 'Magento_CommerceBackendUix::adminuisdk_app_customer_welcome_notifier_menu_welcome_history';
    // Commerce answers false for every resource the Admin UI SDK did not create.
    const post = vi.fn((_path, { json }) => ({ json: async () => ({ allowed: granted && json.resource === menu }) }));
    getCommerceClient.mockResolvedValue({ post });
    expect((await main(input())).statusCode).toBe(statusCode);
    expect(openDatabase).toHaveBeenCalledTimes(granted ? 1 : 0);
    if (!granted) expect(console.error).toHaveBeenCalledWith({ phase: 'history_auth', errorCategory: 'permission_denied' });
  });
  it('denies on ACL lookup errors without using service credentials as a substitute', async () => {
    requirePermission.mockRejectedValueOnce(new Error('sensitive'));
    expect((await main(input())).statusCode).toBe(403);
    expect(openDatabase).not.toHaveBeenCalled();
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('sensitive');
  });
  it('returns 503 instead of empty success on read and close failures', async () => {
    memory.db.collection(COLLECTIONS.history).find.mockImplementationOnce(() => { throw new Error('private database details'); });
    expect((await main(input())).body.status).toBe('history_unavailable');
    memory.db.close.mockRejectedValueOnce(new Error('private database details'));
    expect((await main(input())).statusCode).toBe(503);
    expect(JSON.stringify(console.error.mock.calls)).not.toContain('private database details');
  });
});
