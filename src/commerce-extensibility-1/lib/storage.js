import libDb from '@adobe/aio-lib-db';
import stateLib from '@adobe/aio-lib-state';
import { getImsAuthProvider, resolveImsAuthParams } from '@adobe/aio-commerce-sdk/auth';

/**
 * @typedef {{_id: string, attemptId: string, eventAt: string, receivedAt: string}} Claim
 * @typedef {{_id: string, customerKey: string, eventAt: string, receivedAt: string, status: string}} Receipt
 * @typedef {{status: string, errorCategory: string, captureId?: string}} DeliveryOutcome
 * @typedef {DeliveryOutcome & {_id: string, completedAt: string}} Outcome
 */

export const DB_REGION = 'amer';
export const COLLECTIONS = { claims: 'welcome_claims', history: 'welcome_history', outcomes: 'welcome_outcomes' };
const stateTtl = 30 * 24 * 60 * 60;

/** @param {Record<string, unknown>} params */
export async function openDatabase(params) {
  if (params.WELCOME_DB_REGION !== DB_REGION) throw new Error('invalid_database_region');
  const token = await getImsAuthProvider(resolveImsAuthParams(params)).getAccessToken();
  const db = await libDb.init({ token, region: DB_REGION });
  return db.connect();
}

/** @param {Record<string, unknown>} params */
export async function openDeliveryStore(params) {
  const db = await openDatabase(params);
  try {
    const state = await stateLib.init({ region: DB_REGION });
    return deliveryStore(db, state);
  } catch (error) {
    await db.close();
    throw error;
  }
}

/**
 * The Database client's findOne throws when nothing matches; a missing record is a normal result here.
 * @param {libDb.DbCollection} collection
 * @param {string} id
 */
async function findById(collection, id) {
  const [record] = await collection.find({ _id: id }).limit(1).toArray();
  return record ?? null;
}

/**
 * @param {libDb.DbClient} db
 * @param {Pick<import('@adobe/aio-lib-state').AdobeState, 'put'>} state
 */
export function deliveryStore(db, state) {
  const claims = db.collection(COLLECTIONS.claims);
  const history = db.collection(COLLECTIONS.history);
  const outcomes = db.collection(COLLECTIONS.outcomes);

  /**
   * @param {libDb.DbCollection} collection
   * @param {libDb.Document & {_id: string}} record
   */
  async function immutableInsert(collection, record) {
    try {
      await collection.insertOne(record);
    } catch (error) {
      const existing = await findById(collection, record._id);
      if (!existing || Object.entries(record).some(([key, value]) => Reflect.get(existing, key) !== value)) throw error;
    }
  }

  /** @param {Claim} claim @param {Outcome} [outcome] */
  async function project(claim, outcome) {
    const value = {
      attemptId: claim.attemptId, status: outcome?.status ?? 'received',
      eventAt: claim.eventAt, receivedAt: claim.receivedAt,
      ...(outcome ? { completedAt: outcome.completedAt, errorCategory: outcome.errorCategory,
        ...(outcome.captureId ? { captureId: outcome.captureId } : {}) } : {}),
    };
    await state.put(`welcome-${claim._id}`, JSON.stringify(value), { ttl: stateTtl });
  }

  /** @param {Claim} claim */
  async function receipt(claim) {
    await immutableInsert(history, {
      _id: claim.attemptId, customerKey: claim._id, eventAt: claim.eventAt,
      receivedAt: claim.receivedAt, status: 'received',
    });
  }

  return {
    /** @param {{customerKey: string, attemptId: string}} identity @param {string} eventAt */
    async claim(identity, eventAt) {
      const record = {
        _id: identity.customerKey, attemptId: identity.attemptId,
        eventAt: new Date(eventAt).toISOString(), receivedAt: new Date().toISOString(),
      };
      try {
        await claims.insertOne(record);
      } catch (error) {
        // A lost insert acknowledgement is also fenced: read back, but never send.
        const existing = await findById(claims, record._id);
        if (!existing) throw error;
        if (typeof existing.attemptId !== 'string' || typeof existing.eventAt !== 'string' ||
            typeof existing.receivedAt !== 'string' || typeof existing._id !== 'string') throw new Error('invalid_claim');
        const prior = { _id: existing._id, attemptId: existing.attemptId, eventAt: existing.eventAt, receivedAt: existing.receivedAt };
        await receipt(prior);
        const outcome = await findById(outcomes, prior.attemptId);
        if (outcome) {
          if (typeof outcome._id !== 'string' || typeof outcome.status !== 'string' ||
              typeof outcome.errorCategory !== 'string' || typeof outcome.completedAt !== 'string' ||
              (outcome.captureId !== undefined && typeof outcome.captureId !== 'string')) throw new Error('invalid_outcome');
          await project(prior, { _id: outcome._id, status: outcome.status, errorCategory: outcome.errorCategory,
            completedAt: outcome.completedAt, ...(outcome.captureId ? { captureId: outcome.captureId } : {}) });
        }
        return { acquired: false, status: outcome?.status ?? 'in_progress_or_uncertain' };
      }
      await receipt(record);
      await project(record);
      return { acquired: true, record };
    },
    /** @param {Claim} claim @param {DeliveryOutcome} outcome */
    async complete(claim, outcome) {
      const result = {
        _id: claim.attemptId, status: outcome.status, errorCategory: outcome.errorCategory,
        completedAt: new Date().toISOString(),
        ...(outcome.captureId ? { captureId: outcome.captureId } : {}),
      };
      await immutableInsert(outcomes, result);
      await project(claim, result);
    },
    close: () => db.close(),
  };
}

/** @param {libDb.DbClient} db */
export async function setupIndexes(db) {
  /** @type {[string, Record<string, 1 | -1>, {name: string}][]} */
  const definitions = [
    // MongoDB's built-in _id index is already unique and rejects unique as an option.
    [COLLECTIONS.claims, { _id: 1 }, { name: '_id_' }],
    [COLLECTIONS.history, { _id: 1 }, { name: '_id_' }],
    [COLLECTIONS.outcomes, { _id: 1 }, { name: '_id_' }],
    [COLLECTIONS.history, { customerKey: 1, eventAt: -1, _id: -1 }, { name: 'customer_event_desc' }],
  ];
  for (const [name, keys, options] of definitions) {
    const collection = db.collection(name);
    await collection.createIndex(keys, options);
  }
}

/** @param {unknown} error @param {'database_open' | 'index_setup' | 'database_close'} phase */
export function storageFailureDetails(error, phase) {
  const httpStatusCode = typeof error === 'object' && error !== null &&
    'httpStatusCode' in error ? error.httpStatusCode : undefined;
  return {
    phase, errorCategory: 'storage_failure',
    ...(typeof httpStatusCode === 'number' && Number.isInteger(httpStatusCode) &&
      httpStatusCode >= 100 && httpStatusCode <= 599 ? { httpStatusCode } : {}),
  };
}
