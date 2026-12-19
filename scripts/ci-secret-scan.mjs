import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Deliberately bounded signatures: never print matched content or read ignored credentials.
export const signatures = [
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{40,255})\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b[A-Fa-f0-9]{32}:[A-Za-z0-9+/=_-]{40,128}\b/,
  /(?:CLIENTSECRET|CLIENT_SECRET|client_secret|AIO_RUNTIME_AUTH|AIO_COMMERCE_CONFIG_ENCRYPTION_KEY)\s*["']?\s*[:=]\s*["']?(?!\$\{|process\.env|undefined|null|false|<|YOUR_|your-|example|placeholder|test-|dummy|synthetic|fake-)[A-Za-z0-9+/_=-]{24,256}/,
];

export function hasSecret(content) {
  return signatures.some((pattern) => pattern.test(content));
}

export function included(path) {
  return !/(^|\/)(?:node_modules|dist|build|coverage|\.git|\.generated|\.parcel-cache)(\/|$)/.test(path);
}

function git(args, encoding = 'utf8') {
  return execFileSync('git', args, { encoding, maxBuffer: 64 * 1024 * 1024 });
}

export function scanRepository() {
  const problems = [];
  const paths = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
  for (const path of new Set(paths.filter(included))) {
    const info = lstatSync(path);
    if (info.isSymbolicLink() || !info.isFile()) continue;
    if (info.size > 2 * 1024 * 1024) throw new Error('Current file exceeds safe scan bound');
    if (hasSecret(readFileSync(path, 'utf8'))) problems.push('current working tree');
  }
  // All fetched commits, not just HEAD; full-history checkout is mandatory in CI.
  if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'false') {
    throw new Error('Secret history scan requires a full-history checkout');
  }
  const revisions = git(['rev-list', '--all']).trim().split('\n').filter(Boolean);
  if (revisions.length > 2000) throw new Error('History exceeds 2000 commits; explicit scanner review required');
  const blobs = new Set();
  for (const revision of revisions) {
    const entries = git(['ls-tree', '-r', '-z', revision]).split('\0').filter(Boolean);
    for (const entry of entries) {
      const [metadata, path] = entry.split('\t');
      const [mode, type, hash] = metadata.split(' ');
      if (type !== 'blob' || mode === '120000' || !included(path) || blobs.has(hash)) continue;
      blobs.add(hash);
      if (blobs.size > 20000) throw new Error('History exceeds 20000 blobs; explicit scanner review required');
      if (Number(git(['cat-file', '-s', hash])) > 2 * 1024 * 1024) {
        throw new Error('Historical blob exceeds safe scan bound');
      }
      if (hasSecret(git(['cat-file', 'blob', hash]))) problems.push('git history');
    }
  }
  if (problems.length) throw new Error(`Sensitive signatures detected in ${[...new Set(problems)].join(' and ')} (values suppressed)`);
  console.log(`Secret scan passed: current files and ${revisions.length} commits/${blobs.size} unique blobs`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { scanRepository(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
