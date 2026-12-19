import { writeFile } from 'node:fs/promises';

// AIO build supplies this ignored file; unit tests must also work before a build.
try {
  await writeFile(new URL('../src/commerce-backend-ui-2/web-src/src/config.json', import.meta.url), '{}\n', { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
