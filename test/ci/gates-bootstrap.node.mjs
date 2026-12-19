import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { githubGet, verifyEnvironment, verifyStageEvidence } from '../../scripts/ci-gates.mjs';

const sha = 'a'.repeat(40);

function protectedEnvironment() {
  return {
    can_admins_bypass: false,
    protection_rules: [{
      type: 'required_reviewers', prevent_self_review: true,
      reviewers: [{ type: 'User', reviewer: { id: 1 } }],
    }],
  };
}

test('only non-bypassable independent reviewer protection passes', () => {
  assert.doesNotThrow(() => verifyEnvironment(protectedEnvironment()));
  for (const environment of [
    undefined, {}, { protection_rules: [] },
    { ...protectedEnvironment(), can_admins_bypass: true },
    { ...protectedEnvironment(), can_admins_bypass: undefined },
    { can_admins_bypass: false, protection_rules: [{ type: 'wait_timer' }] },
    { can_admins_bypass: false, protection_rules: [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [] }] },
    { can_admins_bypass: false, protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }] },
  ]) assert.throws(() => verifyEnvironment(environment));
});

test('solo Stage approval never relaxes the default or Production reviewer gate', () => {
  const environment = protectedEnvironment();
  environment.protection_rules[0].prevent_self_review = false;
  assert.doesNotThrow(() => verifyEnvironment(environment, 'Stage'));
  assert.throws(() => verifyEnvironment(environment), /no self-approval/);
  assert.throws(() => verifyEnvironment(environment, 'Production'), /no self-approval/);
  assert.throws(() => verifyEnvironment(environment, 'Other'), /Unknown/);
  assert.doesNotThrow(() => verifyEnvironment(protectedEnvironment(), 'Stage'));
  for (const invalid of [
    { ...environment, can_admins_bypass: true },
    { ...environment, protection_rules: [] },
    { can_admins_bypass: false, protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }] },
    { can_admins_bypass: false, protection_rules: [{ type: 'required_reviewers', prevent_self_review: false, reviewers: [] }] },
  ]) assert.throws(() => verifyEnvironment(invalid, 'Stage'), /mandatory/);
});

test('CLI permits the approved solo Stage policy but rejects it for Production', () => {
  const environment = protectedEnvironment();
  environment.protection_rules[0].prevent_self_review = false;
  const script = `
    globalThis.fetch = async () => ({ ok: true, json: async () => (${JSON.stringify(environment)}) });
    process.argv = [process.execPath, new URL('./scripts/ci-gates.mjs', 'file://' + process.cwd() + '/').pathname, process.env.TEST_ENVIRONMENT];
    await import('./scripts/ci-gates.mjs');
  `;
  for (const target of ['Stage', 'Production']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { GH_TOKEN: 'test', GITHUB_REPOSITORY: 'owner/repo', TEST_ENVIRONMENT: target },
      encoding: 'utf8',
    });
    assert.equal(result.status, target === 'Stage' ? 0 : 1);
    if (target === 'Stage') {
      assert.match(result.stdout, /solo training self-approval permitted/);
      assert.equal(result.stderr, '');
    } else {
      assert.match(result.stderr, /no self-approval/);
      assert.equal(result.stdout, '');
    }
  }
});

test('GitHub lookup is read-only, validates its target and fails on unavailable protection', async () => {
  const options = { token: 'test', repository: 'owner/repo' };
  const result = await githubGet('environments/Stage', {
    ...options,
    fetchImpl: async (url, request) => {
      assert.equal(url, 'https://api.github.com/repos/owner/repo/environments/Stage');
      assert.equal(request.method, undefined);
      assert.equal(request.body, undefined);
      assert.equal(request.headers.authorization, 'Bearer test');
      assert.ok(request.signal instanceof AbortSignal);
      return { ok: true, json: async () => protectedEnvironment() };
    },
  });
  verifyEnvironment(result);
  for (const status of [401, 403, 404, 422, 500]) {
    await assert.rejects(githubGet('environments/Stage', {
      ...options, fetchImpl: async () => ({ ok: false, status }),
    }), new RegExp(String(status)));
  }
  await assert.rejects(githubGet('environments/Stage', { repository: 'owner/repo' }), /read token/);
  await assert.rejects(githubGet('environments/Stage', { ...options, repository: '../bad' }), /valid GitHub repository/);
  await assert.rejects(githubGet('environments/Stage', {
    ...options, fetchImpl: async () => { throw new Error('offline'); },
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
    fetchImpl: async (url, request) => {
      assert.equal(request.method, undefined);
      assert.equal(request.body, undefined);
      return {
        ok: true,
        json: async () => responses[url.includes('/jobs?') ? 'jobs' : url.includes('/artifacts?') ? 'artifacts' : 'run'],
      };
    },
  };
}

test('release evidence requires successful Stage deployment for the exact main commit', async () => {
  await verifyStageEvidence('123', sha, evidenceOptions());
  for (const runChanges of [
    { path: 'other.yml' }, { event: 'pull_request' }, { head_branch: 'other' },
    { head_sha: 'b'.repeat(40) }, { conclusion: 'failure' },
  ]) {
    const run = { path: '.github/workflows/deploy_stage.yml', event: 'push', head_branch: 'main', head_sha: sha, conclusion: 'success', ...runChanges };
    await assert.rejects(verifyStageEvidence('123', sha, evidenceOptions({ run })));
  }
  for (const overrides of [
    { jobs: { jobs: [{ name: 'Deploy to Stage', conclusion: 'skipped' }] } },
    { jobs: { jobs: [] } },
    { artifacts: { artifacts: [{ name: 'validation-evidence', expired: true, size_in_bytes: 10 }] } },
    { artifacts: { artifacts: [{ name: 'validation-evidence', expired: false, size_in_bytes: 0 }] } },
    { artifacts: { artifacts: [] } },
  ]) await assert.rejects(verifyStageEvidence('123', sha, evidenceOptions(overrides)));
  await assert.rejects(verifyStageEvidence('abc', sha, evidenceOptions()), /requires/);
  await assert.rejects(verifyStageEvidence('123', 'main', evidenceOptions()), /requires/);
});

test('CLI rejects unknown environments and absent authorization before any lookup', () => {
  const env = {};
  for (const [target, message] of [
    ['Other', /Unknown deployment environment/], ['Stage', /read token/],
  ]) {
    const result = spawnSync(process.execPath, ['scripts/ci-gates.mjs', target], { env, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
});
