import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { githubGet, verifyEnvironment, verifyStageEvidence } from '../../scripts/ci-gates.mjs';
import { hasSecret, included } from '../../scripts/ci-secret-scan.mjs';
import { snapshot } from '../../scripts/ci-generated-artifacts.mjs';
import { verifyStageInputs } from '../../scripts/ci-stage-inputs.mjs';

function stageInputs() {
  return {
    WELCOME_KEY_SECRET: 'k'.repeat(32), AIO_COMMERCE_CONFIG_ENCRYPTION_KEY: 'test-managed-key',
    WELCOME_TENANT: 'YB2M9eRsaCd1kWHW9kkiqa', WELCOME_IMS_ORG_ID: '045013D3664331DC0A495CD5@AdobeOrg',
    AIO_RUNTIME_NAMESPACE: '3117813-28gpal-stage', WELCOME_DELIVERY_ENABLED: 'false', LOG_LEVEL: 'info',
  };
}

test('Stage configuration is explicit, target-bound and limits enabled delivery to one synthetic address', () => {
  assert.doesNotThrow(() => verifyStageInputs(stageInputs()));
  assert.throws(() => verifyStageInputs({}), /Missing Stage configuration names/);
  for (const changes of [
    { WELCOME_KEY_SECRET: 'short' }, { AIO_RUNTIME_NAMESPACE: 'other-stage' },
    { WELCOME_TENANT: 'other-tenant' }, { WELCOME_IMS_ORG_ID: 'other-org' },
    { WELCOME_DELIVERY_ENABLED: 'true' }, { WELCOME_DELIVERY_ENABLED: '' },
    { LOG_LEVEL: 'unbounded' }, { WELCOME_EVENT_PROVIDER: {} }, { WELCOME_EVENT_CODE: 'invalid value' },
  ]) assert.throws(() => verifyStageInputs({ ...stageInputs(), ...changes }));
  const enabled = { ...stageInputs(), WELCOME_DELIVERY_ENABLED: 'true', WELCOME_EVENT_PROVIDER: 'provider',
    WELCOME_EVENT_CODE: 'code', LAB_CUSTOMER_ALLOWLIST: 'lab@example.com' };
  assert.doesNotThrow(() => verifyStageInputs(enabled));
  for (const changes of [
    { WELCOME_EVENT_PROVIDER: '' }, { WELCOME_EVENT_CODE: '' }, { LAB_CUSTOMER_ALLOWLIST: '' },
    { LAB_CUSTOMER_ALLOWLIST: 'lab@example.org' }, { LAB_CUSTOMER_ALLOWLIST: 'a@example.com,b@example.com' },
  ]) assert.throws(() => verifyStageInputs({ ...enabled, ...changes }));
});

test('Stage build and deployment receive app inputs only inside protected jobs', () => {
  for (const file of ['pr_test.yml', 'deploy_stage.yml']) {
    const workflow = readFileSync(`.github/workflows/${file}`, 'utf8');
    const protectedJob = workflow.slice(workflow.indexOf(file === 'pr_test.yml' ? '  trusted-stage-test:' : '  deploy:'));
    assert.doesNotMatch(workflow.slice(0, workflow.indexOf(protectedJob)), /secrets\./);
    assert.match(protectedJob, file === 'pr_test.yml' ? /environment: stage-test$/m : /environment: Stage$/m);
    assert.match(protectedJob, /node scripts\/ci-stage-inputs\.mjs/);
    const operations = file === 'pr_test.yml' ? ['Build'] : ['Build', 'Deploy'];
    for (const operation of operations) {
      const step = protectedJob.split(`      - name: ${operation}\n`)[1].split('\n      - name:')[0];
      for (const name of ['WELCOME_KEY_SECRET', 'AIO_COMMERCE_CONFIG_ENCRYPTION_KEY', 'LAB_CUSTOMER_ALLOWLIST']) {
        assert.ok(step.includes(`${name}: \${{ secrets.${name} }}`), name);
      }
      for (const name of ['WELCOME_TENANT', 'WELCOME_IMS_ORG_ID', 'WELCOME_EVENT_PROVIDER', 'WELCOME_EVENT_CODE']) {
        assert.ok(step.includes(`${name}: \${{ vars.${name} }}`), name);
      }
      assert.match(step, /WELCOME_DELIVERY_ENABLED: \$\{\{ vars\.WELCOME_DELIVERY_ENABLED \|\| 'false' \}\}/);
    }
  }
  const fork = readFileSync('.github/workflows/ci-validate.yml', 'utf8');
  assert.doesNotMatch(fork, /secrets\.|vars\.|ci-stage-inputs/);
});

const protectedEnvironment = {
  can_admins_bypass: false,
  protection_rules: [{
    type: 'required_reviewers',
    prevent_self_review: true,
    reviewers: [{ type: 'User', reviewer: { id: 123 } }],
  }],
};
const sha = 'a'.repeat(40);

test('deployment supplies the IMS org separately from the numeric Console org', () => {
  for (const [file, suffix] of [['deploy_stage.yml', 'STAGE'], ['deploy_prod.yml', 'PROD']]) {
    const workflow = readFileSync(`.github/workflows/${file}`, 'utf8');
    const deploy = workflow.split('      - name: Deploy\n')[1];
    assert.ok(deploy.includes(`AIO_PROJECT_ORG_ID: \${{ secrets.AIO_PROJECT_ORG_ID_${suffix} }}`));
    assert.ok(deploy.includes(`AIO_PROJECT_ORG_IMS__ORG__ID: \${{ secrets.IMSORGID_${suffix} }}`));
    assert.doesNotMatch(workflow, /AIO_COMMERCE_APP_SKIP_POST_DEPLOY_HOOK/);
    if (suffix === 'STAGE') {
      assert.match(workflow, /config\.get\("project\.org\.ims_org_id"\) !== expected/);
      assert.ok(workflow.indexOf('      - name: Verify Stage project IMS organization')
        < workflow.indexOf('      - name: Deploy\n'));
    } else assert.match(workflow, /if: \$\{\{ false \}\}/);
  }
});

test('every app extension is declared for installation and published by the Stage deployment', () => {
  const extensionIds = (file, pattern) => [...readFileSync(file, 'utf8').matchAll(pattern)].map((match) => match[1]).sort();
  const configured = extensionIds('app.config.yaml', /^ {2}(commerce\/[\w/-]+):$/gm);
  assert.ok(configured.includes('commerce/backend-ui/2'));
  assert.deepEqual(extensionIds('install.yaml', /^ {2}- extensionPointId: (\S+)$/gm), configured);
  const deploy = readFileSync('.github/workflows/deploy_stage.yml', 'utf8').split('      - name: Deploy\n')[1];
  assert.match(deploy, /^ {10}noPublish: false$/m);
  assert.match(readFileSync('.github/workflows/deploy_prod.yml', 'utf8'), /^ {10}noPublish: true$/m);
});

test('published AIO config resolves escaped IMS-org env mapping and the actual preflight denies mismatches', () => {
  const script = 'const config = require("@adobe/aio-lib-core-config"); process.stdout.write(JSON.stringify(config.get("project.org", "env")));';
  const env = { AIO_PROJECT_ORG_ID: '123' };
  const original = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8' });
  assert.equal(original.status, 0);
  assert.deepEqual(JSON.parse(original.stdout), { id: '123' });
  const fixed = spawnSync(process.execPath, ['-e', script], {
    env: { ...env, AIO_PROJECT_ORG_IMS__ORG__ID: 'test-org@AdobeOrg' }, encoding: 'utf8',
  });
  assert.equal(fixed.status, 0);
  assert.deepEqual(JSON.parse(fixed.stdout), { id: '123', ims_org_id: 'test-org@AdobeOrg' });
  const workflow = readFileSync('.github/workflows/deploy_stage.yml', 'utf8');
  const command = workflow.match(/node -e '(const config = require\("@adobe\/aio-lib-core-config"\); const expected = .*?)'/)?.[1];
  assert.ok(command);
  for (const [actual, expected, status] of [
    ['test-org@AdobeOrg', 'test-org@AdobeOrg', 0],
    ['other-org@AdobeOrg', 'test-org@AdobeOrg', 1],
    ['', 'test-org@AdobeOrg', 1], ['test-org@AdobeOrg', '', 1],
  ]) {
    const result = spawnSync(process.execPath, ['-e', command], {
      env: { AIO_PROJECT_ORG_IMS__ORG__ID: actual, WELCOME_IMS_ORG_ID: expected },
      encoding: 'utf8',
    });
    assert.equal(result.status, status);
    if (status) {
      assert.match(result.stderr, /does not match the approved Stage organization/);
      assert.equal(result.stdout, '');
    } else assert.match(result.stdout, /Stage project IMS organization verified/);
  }
});

test('reviewer gate accepts only enforced, non-bypassable review', () => {
  assert.doesNotThrow(() => verifyEnvironment(protectedEnvironment));
  for (const environment of [
    undefined, {}, { ...protectedEnvironment, can_admins_bypass: true },
    { ...protectedEnvironment, can_admins_bypass: undefined },
    { ...protectedEnvironment, protection_rules: [] },
    { ...protectedEnvironment, protection_rules: [{ type: 'required_reviewers', reviewers: [] }] },
    { ...protectedEnvironment, protection_rules: [{
      ...protectedEnvironment.protection_rules[0], prevent_self_review: false,
    }] },
  ]) assert.throws(() => verifyEnvironment(environment), /mandatory/);
});

test('read-only API gate rejects errors, missing credentials and malformed repo', async () => {
  for (const status of [401, 403, 404, 422, 500]) {
    await assert.rejects(githubGet('environments/Stage', {
      token: 'test-token', repository: 'owner/repo',
      fetchImpl: async (url, options) => {
        assert.equal(url, 'https://api.github.com/repos/owner/repo/environments/Stage');
        assert.equal(options.method, undefined);
        assert.equal(options.headers.authorization, 'Bearer test-token');
        return { ok: false, status };
      },
    }), new RegExp(String(status)));
  }
  await assert.rejects(githubGet('environments/Stage', { repository: 'owner/repo' }), /read token/);
  await assert.rejects(githubGet('environments/Stage', { token: 'test', repository: '../bad' }), /read token/);
  await assert.rejects(githubGet('environments/Stage', {
    token: 'test', repository: 'owner/repo', fetchImpl: async () => { throw new Error('offline'); },
  }), /offline/);
});

function evidenceOptions(overrides = {}) {
  const responses = {
    run: { path: '.github/workflows/deploy_stage.yml', event: 'push', head_branch: 'main', head_sha: sha, conclusion: 'success' },
    jobs: { jobs: [{ name: 'Deploy to Stage', conclusion: 'success' }] },
    artifacts: { artifacts: [{ name: 'validation-evidence', expired: false, size_in_bytes: 10 }] },
    ...overrides,
  };
  return {
    token: 'test', repository: 'owner/repo',
    fetchImpl: async (url) => ({
      ok: true,
      json: async () => responses[url.includes('/jobs?') ? 'jobs' : url.includes('/artifacts?') ? 'artifacts' : 'run'],
    }),
  };
}

test('release evidence must match commit, Stage workflow, successful deployment, and live artifact', async () => {
  await verifyStageEvidence('123', sha, evidenceOptions());
  for (const overrides of [
    { run: { path: 'other.yml', event: 'push', head_branch: 'main', head_sha: sha, conclusion: 'success' } },
    { run: { path: '.github/workflows/deploy_stage.yml', event: 'pull_request', head_branch: 'main', head_sha: sha, conclusion: 'success' } },
    { run: { path: '.github/workflows/deploy_stage.yml', event: 'push', head_branch: 'main', head_sha: 'b'.repeat(40), conclusion: 'success' } },
    { jobs: { jobs: [{ name: 'Deploy to Stage', conclusion: 'skipped' }] } },
    { artifacts: { artifacts: [{ name: 'validation-evidence', expired: true, size_in_bytes: 10 }] } },
    { artifacts: { artifacts: [] } },
  ]) await assert.rejects(verifyStageEvidence('123', sha, evidenceOptions(overrides)));
  await assert.rejects(verifyStageEvidence('abc', sha, evidenceOptions()), /requires/);
  await assert.rejects(verifyStageEvidence('123', 'main', evidenceOptions()), /requires/);
});

test('bounded secret signatures detect real-shaped credentials, not placeholders', () => {
  for (const value of [
    `ghp_${'a'.repeat(36)}`, `github_pat_${'a'.repeat(70)}`,
    `AKIA${'A'.repeat(16)}`, `-----BEGIN ${'PRIVATE KEY'}-----`,
    `${'a'.repeat(32)}:${'b'.repeat(64)}`,
    `CLIENTSECRET=${'a'.repeat(40)}`, `client_secret: "${'a'.repeat(40)}"`,
  ]) assert.equal(hasSecret(value), true);
  for (const value of [
    'CLIENTSECRET=${{ secrets.CLIENTSECRET_STAGE }}',
    'CLIENTSECRET=YOUR_CLIENT_SECRET_VALUE_HERE',
    'const client_secret = process.env.CLIENT_SECRET',
    'AIO_RUNTIME_AUTH=<runtime-auth>',
    'safe documentation and synthetic lab data',
  ]) assert.equal(hasSecret(value), false, value);
  for (const path of ['node_modules/x.js', 'src/node_modules/x.js', 'dist/app.js', 'src/x/.generated/app.js', '.parcel-cache/data.mdb']) {
    assert.equal(included(path), false);
  }
  assert.equal(included('src/action.js'), true);
});

test('ignored artifact snapshots track content, stale paths and symlinks independently of git', () => {
  const directory = join('test', 'ci', `.fixture-${process.pid}`);
  mkdirSync(directory);
  try {
    const path = join(directory, 'output.js');
    writeFileSync(path, 'one');
    const first = snapshot([directory]);
    writeFileSync(path, 'two');
    assert.notDeepEqual(snapshot([directory]), first);
    writeFileSync(join(directory, 'stale.js'), 'stale');
    assert.equal(Object.keys(snapshot([directory])).length, 2);
    symlinkSync('output.js', join(directory, 'link.js'));
    assert.throws(() => snapshot([directory]), /symbolic links/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('scanner CLI rejects a removed historical secret without disclosing its value', () => {
  const directory = join('test', 'ci', `.history-fixture-${process.pid}`);
  const script = resolve('scripts/ci-secret-scan.mjs');
  mkdirSync(directory);
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=.no-hooks',
    '-c', 'commit.gpgsign=false',
    '-c', 'user.name=CI fixture',
    '-c', 'user.email=ci@example.invalid',
    ...args,
  ], { cwd: directory, stdio: 'pipe' });
  const scan = () => spawnSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' });
  try {
    git('-c', 'init.templateDir=', 'init', '--quiet');
    writeFileSync(join(directory, 'action.js'), 'export const safe = true;');
    git('add', '.');
    git('commit', '--quiet', '-m', 'Safe source');
    assert.equal(scan().status, 0);
    const secret = `ghp_${'z'.repeat(36)}`;
    writeFileSync(join(directory, 'action.js'), secret);
    const current = scan();
    assert.equal(current.status, 1);
    assert.match(current.stderr, /current working tree/);
    assert.equal(current.stderr.includes(secret), false);
    git('add', '.');
    git('commit', '--quiet', '-m', 'Synthetic secret fixture');
    writeFileSync(join(directory, 'action.js'), 'export const safe = true;');
    git('add', '.');
    git('commit', '--quiet', '-m', 'Remove fixture value');
    const historical = scan();
    assert.equal(historical.status, 1);
    assert.match(historical.stderr, /git history/);
    assert.equal(historical.stderr.includes(secret), false);
    assert.equal(historical.stdout.includes(secret), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('workflow contracts retain Adobe versions, no PR-target, shared Stage lock and inert Production', () => {
  const root = '.github/workflows/';
  const pr = readFileSync(`${root}pr_test.yml`, 'utf8');
  const stage = readFileSync(`${root}deploy_stage.yml`, 'utf8');
  const prod = readFileSync(`${root}deploy_prod.yml`, 'utf8');
  const validation = readFileSync(`${root}ci-validate.yml`, 'utf8');
  for (const workflow of [pr, stage, prod, validation]) {
    assert.doesNotMatch(workflow, /^\s*pull_request_target:/m);
    assert.doesNotMatch(workflow, /aio-apps-action@(?!4\.1\.0)/);
    assert.match(workflow, /aio-cli-setup-action@1\.3\.0/);
    assert.match(workflow, /command: build/);
    assert.match(workflow, /run: aio app test/);
  }
  assert.match(pr, /if: github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(stage, /group: customer-welcome-Stage$/m);
  assert.match(stage, /environment: Stage$/m);
  // A deployment waiting for approval must not hold up pull-request tests.
  assert.match(pr, /group: customer-welcome-stage-test$/m);
  assert.doesNotMatch(pr, /AIO_RUNTIME_AUTH|command: deploy|environment: (Stage|Production)$/m);
  assert.match(prod, /if: \$\{\{ false \}\}/);
  assert.match(prod, /environment: Production/);
  assert.doesNotMatch(validation, /secrets\.|environment:|command: deploy|oauth_sts/);
  assert.match(validation, /fetch-depth: 0/);
  assert.match(stage, /needs: \[validate, stage-protection\]/);
});
