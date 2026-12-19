import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveAuth: vi.fn(), token: vi.fn(), initDb: vi.fn(), initState: vi.fn(),
  connect: vi.fn(), close: vi.fn(), createIndex: vi.fn(), collection: vi.fn(),
}));
vi.mock('@adobe/aio-commerce-sdk/auth', () => ({
  resolveImsAuthParams: mocks.resolveAuth,
  getImsAuthProvider: () => ({ getAccessToken: mocks.token }),
}));
vi.mock('@adobe/aio-lib-db', () => ({ default: { init: mocks.initDb } }));
vi.mock('@adobe/aio-lib-state', () => ({ default: { init: mocks.initState } }));
import { openDatabase, openDeliveryStore, setupIndexes, storageFailureDetails } from '../src/commerce-extensibility-1/lib/storage.js';
import { installHistory } from '../scripts/setup-history.js';
import { main as setupHistory } from '../src/commerce-extensibility-1/actions/setup-history/index.js';

const params = { WELCOME_DB_REGION: 'amer' };
const context = { params, logger: { error: vi.fn() } };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveAuth.mockReturnValue({ resolved: true });
  mocks.token.mockResolvedValue('ephemeral-test-token');
  mocks.initDb.mockResolvedValue({ connect: mocks.connect });
  mocks.collection.mockReturnValue({ createIndex: mocks.createIndex });
  mocks.connect.mockResolvedValue({ close: mocks.close, collection: mocks.collection });
  mocks.initState.mockResolvedValue({ put: vi.fn() });
});

describe('Adobe storage adapters and installation', () => {
  it('uses managed SDK authentication and explicitly selects amer', async () => {
    await openDatabase(params);
    expect(mocks.resolveAuth).toHaveBeenCalledWith(params);
    expect(mocks.initDb).toHaveBeenCalledWith({ token: 'ephemeral-test-token', region: 'amer' });
    expect(mocks.connect).toHaveBeenCalledOnce();
  });
  it('does not silently use a default or incompatible region', async () => {
    await expect(openDatabase({ WELCOME_DB_REGION: 'emea' })).rejects.toThrow('invalid_database_region');
    expect(mocks.token).not.toHaveBeenCalled();
  });
  it('does not open a database when authentication fails', async () => {
    mocks.token.mockRejectedValue(new Error('authentication failed'));
    await expect(openDatabase(params)).rejects.toThrow('authentication failed');
    expect(mocks.initDb).not.toHaveBeenCalled();
  });
  it('surfaces database connection failures', async () => {
    mocks.connect.mockRejectedValue(new Error('connection failed'));
    await expect(openDatabase(params)).rejects.toThrow('connection failed');
  });
  it('closes the database and fails if State is unavailable', async () => {
    mocks.initState.mockRejectedValue(new Error('state unavailable'));
    await expect(openDeliveryStore(params)).rejects.toThrow('state unavailable');
    expect(mocks.initState).toHaveBeenCalledWith({ region: 'amer' });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it('sets up all required indexes during installation and closes its database', async () => {
    await expect(installHistory({}, context)).resolves.toEqual({ status: 'history_ready' });
    expect(mocks.createIndex).toHaveBeenCalledTimes(4);
    expect(mocks.collection.mock.calls).toEqual([
      ['welcome_claims'], ['welcome_history'], ['welcome_outcomes'], ['welcome_history'],
    ]);
    expect(mocks.createIndex.mock.calls).toEqual([
      [{ _id: 1 }, { name: '_id_' }],
      [{ _id: 1 }, { name: '_id_' }],
      [{ _id: 1 }, { name: '_id_' }],
      [{ customerKey: 1, eventAt: -1, _id: -1 }, { name: 'customer_event_desc' }],
    ]);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it('uses native Database serialization without unsupported built-in index options', async () => {
    const { default: libDb } = await vi.importActual('@adobe/aio-lib-db');
    const db = await libDb.init({
      token: 'ephemeral-test-token', region: 'amer', ow: { namespace: 'test-stage' },
    });
    const post = vi.fn(async (_url, body) => {
      const request = JSON.parse(body);
      if (request.options?.name === '_id_' && 'unique' in request.options) {
        return { data: { success: false, message: 'InvalidIndexSpecificationOption' }, headers: {} };
      }
      return { data: { success: true, data: request.options.name }, headers: {} };
    });
    db.axiosClient.post = post;
    const client = await db.connect();
    await expect(setupIndexes(client)).resolves.toBeUndefined();
    await expect(setupIndexes(client)).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledTimes(8);
    await expect(client.collection('welcome_claims').createIndex(
      { _id: 1 }, { name: '_id_', unique: true },
    )).rejects.toThrow('InvalidIndexSpecificationOption');
    await client.close();
  });
  it('fails installation on an index conflict with a fixed log category', async () => {
    mocks.createIndex.mockRejectedValue(new Error('untrusted platform details'));
    await expect(installHistory({}, context)).rejects.toThrow('history_setup_failure');
    expect(context.logger.error).toHaveBeenCalledWith('Welcome history setup failed', {
      phase: 'index_setup', errorCategory: 'storage_failure',
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it('does not report successful installation after database close fails', async () => {
    mocks.close.mockRejectedValue(new Error('close failed'));
    await expect(installHistory({}, context)).rejects.toThrow('history_setup_failure');
    expect(context.logger.error).toHaveBeenCalledWith('Welcome history database close failed', {
      phase: 'database_close', errorCategory: 'storage_failure',
    });
  });
  it('distinguishes installation authentication failure without exposing credentials', async () => {
    mocks.token.mockRejectedValue(Object.assign(new Error('untrusted credential details'), { httpStatusCode: 403 }));
    await expect(installHistory({}, context)).rejects.toThrow('history_setup_failure');
    expect(context.logger.error).toHaveBeenCalledWith('Welcome history setup failed', {
      phase: 'database_open', errorCategory: 'storage_failure', httpStatusCode: 403,
    });
    expect(mocks.createIndex).not.toHaveBeenCalled();
  });
  it.each([undefined, null, '403', 99, 600, 403.5])('omits invalid status metadata %s', httpStatusCode => {
    expect(storageFailureDetails({ httpStatusCode, message: 'untrusted details' }, 'index_setup')).toEqual({
      phase: 'index_setup', errorCategory: 'storage_failure',
    });
  });
  it('sets up indexes through the private action and closes its database', async () => {
    await expect(setupHistory(params)).resolves.toEqual({ statusCode: 200, body: { status: 'history_ready' } });
    expect(mocks.createIndex).toHaveBeenCalledTimes(4);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each(['database_open', 'index_setup', 'database_close'])('fails the private setup action in %s', async phase => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = Object.assign(new Error('untrusted service details'), { httpStatusCode: 500 });
    if (phase === 'database_open') mocks.token.mockRejectedValue(error);
    if (phase === 'index_setup') mocks.createIndex.mockRejectedValue(error);
    if (phase === 'database_close') mocks.close.mockRejectedValue(error);
    try {
      await expect(setupHistory(params)).resolves.toEqual({
        statusCode: 503, body: { status: 'history_setup_failure' },
      });
      expect(log).toHaveBeenCalledWith({ phase, errorCategory: 'storage_failure', httpStatusCode: 500 });
      expect(mocks.close).toHaveBeenCalledTimes(phase === 'database_open' ? 0 : 1);
    } finally {
      log.mockRestore();
    }
  });
});
