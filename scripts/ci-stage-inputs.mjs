import { pathToFileURL } from 'node:url';
import { identityConfig } from '../src/commerce-extensibility-1/lib/identity.js';

export function verifyStageInputs(env) {
  const required = ['WELCOME_KEY_SECRET', 'AIO_COMMERCE_CONFIG_ENCRYPTION_KEY',
    'WELCOME_TENANT', 'WELCOME_IMS_ORG_ID', 'AIO_RUNTIME_NAMESPACE'];
  const missing = required.filter(name => typeof env[name] !== 'string' || !env[name].trim());
  if (missing.length) throw new Error(`Missing Stage configuration names: ${missing.join(', ')}`);
  identityConfig(env);
  if (env.AIO_RUNTIME_NAMESPACE !== '3117813-28gpal-stage'
    || env.WELCOME_TENANT !== 'YB2M9eRsaCd1kWHW9kkiqa'
    || env.WELCOME_IMS_ORG_ID !== '045013D3664331DC0A495CD5@AdobeOrg') {
    throw new Error('Stage namespace, tenant or IMS organization does not match the approved target');
  }
  if (!['true', 'false'].includes(env.WELCOME_DELIVERY_ENABLED)) {
    throw new Error('WELCOME_DELIVERY_ENABLED must be true or false');
  }
  if (!['error', 'warn', 'info', 'debug'].includes(env.LOG_LEVEL)) {
    throw new Error('Invalid LOG_LEVEL');
  }
  for (const name of ['WELCOME_EVENT_PROVIDER', 'WELCOME_EVENT_CODE']) {
    if (env[name] && !/^[A-Za-z0-9:_.@/-]{1,256}$/.test(env[name])) {
      throw new Error(`Invalid Stage configuration name: ${name}`);
    }
  }
  if (env.WELCOME_DELIVERY_ENABLED === 'true') {
    if (!env.WELCOME_EVENT_PROVIDER || !env.WELCOME_EVENT_CODE) {
      throw new Error('Enabled delivery requires WELCOME_EVENT_PROVIDER and WELCOME_EVENT_CODE');
    }
    if (!/^[A-Za-z0-9._+-]+@example\.com$/.test(env.LAB_CUSTOMER_ALLOWLIST ?? '')) {
      throw new Error('Enabled delivery requires LAB_CUSTOMER_ALLOWLIST to be exactly one synthetic example.com address');
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    verifyStageInputs(process.env);
    console.log(`Stage app configuration verified; delivery ${process.env.WELCOME_DELIVERY_ENABLED === 'true' ? 'ENABLED for one synthetic address' : 'disabled'}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
