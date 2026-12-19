import { defineCustomInstallationStep } from '@adobe/aio-commerce-lib-app/management';
import { openDatabase, setupIndexes, DB_REGION } from '../src/commerce-extensibility-1/lib/storage.js';

/** @type {import('@adobe/aio-commerce-lib-app/management').CustomInstallationStepHandler} */
export const installHistory = async (_config, context) => {
  let db;
  try {
    db = await openDatabase({ ...context.params, WELCOME_DB_REGION: DB_REGION });
    await setupIndexes(db);
    return { status: 'history_ready' };
  } catch {
    context.logger.error('Welcome history setup failed');
    throw new Error('history_setup_failure');
  } finally {
    if (db) {
      try { await db.close(); } catch {
        context.logger.error('Welcome history database close failed');
        throw new Error('history_setup_failure');
      };
    }
  }
}

export default defineCustomInstallationStep({ install: installHistory });
