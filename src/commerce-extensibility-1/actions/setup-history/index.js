import { openDatabase, setupIndexes } from '../../lib/storage.js';

export async function main(params) {
  let db;
  try {
    db = await openDatabase(params);
    await setupIndexes(db);
    return { statusCode: 200, body: { status: 'history_ready' } };
  } catch {
    console.error({ phase: 'history_setup', errorCategory: 'storage_failure' });
    return { statusCode: 503, body: { status: 'history_setup_failure' } };
  } finally {
    if (db) {
      try { await db.close(); } catch {
        console.error({ phase: 'history_setup_close', errorCategory: 'storage_failure' });
        return { statusCode: 503, body: { status: 'history_setup_failure' } };
      }
    }
  }
}
