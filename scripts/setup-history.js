import { defineCustomInstallationStep } from '@adobe/aio-commerce-lib-app/management';
import { openDatabase, setupIndexes, storageFailureDetails, DB_REGION } from '../src/commerce-extensibility-1/lib/storage.js';

/** @type {import('@adobe/aio-commerce-lib-app/management').CustomInstallationStepHandler} */
export const installHistory = async (_config, context) => {
  let db;
  /** @type {'database_open' | 'index_setup'} */
  let phase = 'database_open';
  try {
    db = await openDatabase({ ...context.params, WELCOME_DB_REGION: DB_REGION });
    phase = 'index_setup';
    await setupIndexes(db);
    return { status: 'history_ready' };
  } catch (error) {
    context.logger.error('Welcome history setup failed', storageFailureDetails(error, phase));
    throw new Error('history_setup_failure');
  } finally {
    if (db) {
      try { await db.close(); } catch (error) {
        context.logger.error('Welcome history database close failed', storageFailureDetails(error, 'database_close'));
        throw new Error('history_setup_failure');
      };
    }
  }
}

export default defineCustomInstallationStep({ install: installHistory });
