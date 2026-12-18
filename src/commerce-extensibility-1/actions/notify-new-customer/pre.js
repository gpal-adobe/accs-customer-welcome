import appConfig from '#app.commerce.config';
import { initialize, getConfigurationByKey } from '@adobe/aio-commerce-lib-config';

export async function resolveCaptureUrl(params) {
  try {
    await initialize({ schema: appConfig.businessConfig.schema, params });
    // No selector: the global application setting is used for this lab.
    const result = await getConfigurationByKey('welcome_webhook_url');
    const field = appConfig.businessConfig.schema.find(item => item.name === 'welcome_webhook_url');
    // Never mask an initialize or retrieval error by using the default.
    const value = result?.config?.value == null ? field?.default : result.config.value;
    if (typeof value !== 'string' || !value.trim()) throw new Error('invalid_configuration');
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password || parsed.hash) {
      throw new Error('invalid_configuration');
    }
    return parsed.href;
  } catch (error) {
    // The underlying exception can contain configuration values; never emit it.
    console.error({ phase: 'configuration', errorType: error instanceof Error ? error.name : 'UnknownError' });
    throw new Error('configuration_error');
  }
}
