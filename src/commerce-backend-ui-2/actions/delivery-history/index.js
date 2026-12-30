import { getCommerceClient } from '@adobe/aio-commerce-lib-app';
import { getForwardedImsAuthProvider } from '@adobe/aio-commerce-sdk/auth';
import { AdminUiPermissionDeniedError, getAdminUiPermissionClient } from '@adobe/aio-commerce-lib-admin-ui/api';
import { getMenuAclResourceId } from '@adobe/aio-commerce-lib-admin-ui/menu';
import { openDatabase } from '../../../commerce-extensibility-1/lib/storage.js';
import { historyRequest, readHistory } from '../../../commerce-extensibility-1/lib/history.js';

const response = (statusCode, body) => ({
  statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body,
});

export async function main(params) {
  if (params.__ow_method !== 'post') return response(405, { status: 'method_not_allowed' });
  const headers = params.__ow_headers;
  if (typeof headers?.authorization !== 'string' || !/^Bearer \S+$/i.test(headers.authorization) ||
      typeof params.WELCOME_IMS_ORG_ID !== 'string' || !params.WELCOME_IMS_ORG_ID ||
      headers['x-gw-ims-org-id'] !== params.WELCOME_IMS_ORG_ID) {
    console.error({ phase: 'history_auth', errorCategory: 'unauthorized' });
    return response(403, { status: 'forbidden' });
  }
  let request;
  try {
    request = historyRequest(params);
  } catch {
    console.error({ phase: 'history_validation', errorCategory: 'invalid_request' });
    return response(400, { status: 'invalid_history_request' });
  }
  try {
    const client = await getCommerceClient(getForwardedImsAuthProvider({ from: 'headers', headers }));
    const permissions = getAdminUiPermissionClient({ httpClient: client, denyOnError: false, cacheTtlMs: 0 });
    // This check only knows Admin UI SDK resources; core ones such as Magento_Customer::manage are always denied.
    await permissions.require(getMenuAclResourceId('customer-welcome-notifier', 'welcome_history'));
  } catch (error) {
    const errorCategory = error instanceof AdminUiPermissionDeniedError ? 'permission_denied' : 'permission_failure';
    console.error({ phase: 'history_auth', errorCategory });
    return response(403, { status: 'forbidden' });
  }
  let db;
  let result;
  try {
    db = await openDatabase(params);
    result = response(200, await readHistory(db, params, request));
  } catch {
    console.error({ phase: 'history_read', errorCategory: 'storage_failure' });
    result = response(503, { status: 'history_unavailable' });
  } finally {
    if (db) {
      try { await db.close(); } catch {
        console.error({ phase: 'history_close', errorCategory: 'storage_failure' });
        result = response(503, { status: 'history_unavailable' });
      }
    }
  }
  return result;
}
