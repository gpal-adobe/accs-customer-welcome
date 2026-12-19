import { COLLECTIONS } from './storage.js';
import { customerKey, customerId, decodeCursor, encodeCursor } from './identity.js';

const digest = /^[a-f0-9]{64}$/;
const categories = new Set(['none', 'capture_failure', 'invalid_capture_response', 'update_failure', 'upstream_failure']);
const states = new Set(['delivered', 'failed', 'uncertain']);

function timestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function historyRequest(params) {
  const id = customerId(params.customerId);
  const limit = params.limit === undefined ? 20 : params.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || params.filter !== undefined) throw new Error('invalid_history_request');
  const key = customerKey(params, id);
  const cursor = params.cursor === undefined ? null : decodeCursor(params, key, params.cursor);
  return { key, limit, cursor };
}

export async function readHistory(db, params, request) {
  const { key, limit, cursor } = request;
  const filter = { customerKey: key };
  if (cursor) filter.$or = [
    { eventAt: { $lt: cursor.time } },
    { eventAt: cursor.time, _id: { $lt: cursor.id } },
  ];
  const receipts = await db.collection(COLLECTIONS.history).find(filter)
    .sort({ eventAt: -1, _id: -1 }).limit(limit + 1).toArray();
  for (const receipt of receipts) {
    if (!digest.test(receipt._id) || receipt.customerKey !== key ||
        !timestamp(receipt.eventAt) || !timestamp(receipt.receivedAt)) throw new Error('invalid_history_record');
  }
  const selected = receipts.slice(0, limit);
  const outcomes = selected.length ? await db.collection(COLLECTIONS.outcomes)
    .find({ _id: { $in: selected.map(item => item._id) } }).limit(limit).toArray() : [];
  const byId = new Map(outcomes.map(outcome => [outcome._id, outcome]));
  const attempts = selected.map(receipt => {
    const outcome = byId.get(receipt._id);
    if (outcome && (!states.has(outcome.status) || !categories.has(outcome.errorCategory) ||
        !timestamp(outcome.completedAt) || (outcome.captureId !== undefined &&
        (typeof outcome.captureId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(outcome.captureId))))) {
      throw new Error('invalid_history_record');
    }
    return {
      attemptId: receipt._id, eventAt: receipt.eventAt, receivedAt: receipt.receivedAt,
      status: outcome?.status ?? 'in_progress_or_uncertain',
      ...(outcome ? { completedAt: outcome.completedAt, errorCategory: outcome.errorCategory,
        ...(outcome.captureId ? { captureId: outcome.captureId } : {}) } : {}),
    };
  });
  return {
    attempts,
    nextCursor: receipts.length > limit ? encodeCursor(params, key, selected.at(-1)) : null,
  };
}
