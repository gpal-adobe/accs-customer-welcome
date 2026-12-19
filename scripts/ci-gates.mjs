import { pathToFileURL } from 'node:url';

export async function githubGet(path, { token, repository, fetchImpl = fetch }) {
  if (!token || !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(repository || '')) {
    throw new Error('A read token and valid GitHub repository are required');
  }
  const response = await fetchImpl(`https://api.github.com/repos/${repository}/${path}`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`GitHub protection/evidence lookup failed (${response.status})`);
  return response.json();
}

export function verifyEnvironment(environment, name = 'Production') {
  if (!['Stage', 'Production'].includes(name)) throw new Error('Unknown deployment environment');
  const rules = environment?.protection_rules;
  const reviewers = rules?.find((rule) => rule.type === 'required_reviewers');
  // Owner self-approval is an explicit Stage-only exception for this solo training lab.
  const selfReviewValid = name === 'Stage'
    ? typeof reviewers?.prevent_self_review === 'boolean'
    : reviewers?.prevent_self_review === true;
  if (!reviewers?.reviewers?.length || !selfReviewValid
    || environment.can_admins_bypass !== false) {
    throw new Error(name === 'Stage'
      ? 'Required reviewers, explicit self-review policy, and no administrator bypass are mandatory'
      : 'Required reviewers, no self-approval, and no administrator bypass are mandatory');
  }
}

export async function verifyStageEvidence(runId, sha, options) {
  if (!/^[1-9]\d*$/.test(runId || '') || !/^[a-f0-9]{40}$/.test(sha || '')) {
    throw new Error('Release requires CI-Evidence-Run: <run-id> and an immutable commit SHA');
  }
  const run = await githubGet(`actions/runs/${runId}`, options);
  if (run.path !== '.github/workflows/deploy_stage.yml' || run.event !== 'push'
    || run.head_branch !== 'main' || run.head_sha !== sha || run.conclusion !== 'success') {
    throw new Error('Stage evidence must be a successful main push for the release commit');
  }
  const jobs = await githubGet(`actions/runs/${runId}/jobs?per_page=100`, options);
  if (!jobs.jobs?.some((job) => job.name === 'Deploy to Stage' && job.conclusion === 'success')) {
    throw new Error('A successful reviewer-gated Stage deployment is required');
  }
  const artifacts = await githubGet(`actions/runs/${runId}/artifacts?per_page=100`, options);
  if (!artifacts.artifacts?.some((artifact) => artifact.name === 'validation-evidence'
    && artifact.expired === false && artifact.size_in_bytes > 0)) {
    throw new Error('Unexpired validation evidence is required');
  }
}

async function main() {
  const options = { token: process.env.GH_TOKEN, repository: process.env.GITHUB_REPOSITORY };
  const environment = process.argv[2];
  if (!['Stage', 'Production'].includes(environment)) throw new Error('Unknown deployment environment');
  verifyEnvironment(await githubGet(`environments/${environment}`, options), environment);
  if (environment === 'Production') {
    const evidence = process.env.RELEASE_BODY?.match(/^CI-Evidence-Run: ([1-9]\d*)\s*$/m)?.[1];
    await verifyStageEvidence(evidence, process.env.RELEASE_SHA, options);
  }
  console.log(environment === 'Stage'
    ? 'Stage reviewer protections verified (solo training self-approval permitted)'
    : 'Production reviewer protections and evidence verified');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
