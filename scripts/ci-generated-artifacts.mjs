import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const generated = [
  'src/commerce-extensibility-1/.generated',
  'src/commerce-configuration-1/.generated',
];
const required = [
  `${generated[0]}/app.commerce.config.js`,
  `${generated[0]}/app.commerce.manifest.json`,
  `${generated[0]}/actions/app-management/app-config.js`,
  `${generated[0]}/actions/app-management/association.js`,
  `${generated[0]}/actions/app-management/installation.js`,
  `${generated[1]}/configuration-schema.json`,
  `${generated[1]}/actions/app-management/config.js`,
  `${generated[1]}/actions/app-management/scope-tree.js`,
];

export function snapshot(directories) {
  const result = {};
  function walk(directory) {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw new Error('Generated output may not contain symbolic links');
      if (info.isDirectory()) walk(path);
      else result[path] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  }
  for (const directory of directories) walk(directory);
  return result;
}

export function verifyGeneratedArtifacts() {
  const before = snapshot(generated);
  for (const path of required) if (!before[path]) throw new Error(`Missing SDK-generated artifact: ${path}`);
  // Ignored output is not visible to git diff. Clean regeneration also catches stale files.
  for (const directory of generated) rmSync(directory, { recursive: true, force: true });
  execFileSync('node', ['node_modules/@adobe/aio-commerce-lib-app/bin/cli.mjs', 'hooks', 'postinstall'], {
    stdio: 'inherit',
  });
  const after = snapshot(generated);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error('SDK-generated file paths/content differ after clean regeneration');
  }
  console.log(`Verified ${Object.keys(after).length} ignored SDK artifacts against clean source regeneration`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { verifyGeneratedArtifacts(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
