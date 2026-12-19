import { openDatabase, setupIndexes, storageFailureDetails } from '../../lib/storage.js';

export async function main(params) {
  let db;
  /** @type {'database_open' | 'index_setup'} */
  let phase = 'database_open';
  try {
    db = await openDatabase(params);
    phase = 'index_setup';
    await setupIndexes(db);
    return { statusCode: 200, body: { status: 'history_ready' } };
  } catch (error) {
    console.error(storageFailureDetails(error, phase));
    return { statusCode: 503, body: { status: 'history_setup_failure' } };
  } finally {
    if (db) {
      try { await db.close(); } catch (error) {
        console.error(storageFailureDetails(error, 'database_close'));
        return { statusCode: 503, body: { status: 'history_setup_failure' } };
      }
    }
  }
}
