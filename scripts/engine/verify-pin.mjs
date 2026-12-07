#!/usr/bin/env node
/**
 * CI check: the engine commit DCC says it is tested against (operational-engine/ENGINE-PIN) must exist in the engine repository and be part of
 * its integration branch postiz-develop (merged, so reviewed and through that repository's CI), and the engine's CI must have passed on it.
 *
 *   node scripts/engine/verify-pin.mjs        (uses GITHUB_TOKEN when set, to avoid rate limits)
 *
 * It does not need the engine cloned: it asks GitHub. It fails closed: an answer it cannot read is a failure.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePin } from './engine-repo.mjs';

const root = resolve(import.meta.dirname, '..', '..');

/** `compare/<pin>...<branch>`: identical or ahead means the pin is the branch tip or one of its ancestors. */
export function pinIsOnBranch(compareStatus) {
  return compareStatus === 'identical' || compareStatus === 'ahead';
}

/** The combined state of the engine's checks on a commit: only "success" passes. */
export function checksPassed(runs) {
  const list = runs ?? [];
  const required = ['verify (install, test, build)', 'security (dependencies and secrets)'];
  return required.every((name) => list.some((r) => r.name === name && r.conclusion === 'success'));
}

export async function verify(pin, fetchImpl = fetch, token = process.env.GITHUB_TOKEN) {
  const headers = {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const get = async (path) => {
    const response = await fetchImpl(`https://api.github.com/repos/${pin.repository}/${path}`, {
      headers,
    });
    if (!response.ok)
      throw new Error(`GitHub answered ${response.status} for ${path.split('?')[0]}`);
    return response.json();
  };
  const problems = [];
  const compare = await get(`compare/${pin.commit}...${pin.branch}`);
  if (!pinIsOnBranch(compare.status))
    problems.push(
      `the pinned commit is not part of ${pin.branch} (compare says "${compare.status}")`,
    );
  const checks = await get(`commits/${pin.commit}/check-runs?per_page=100`);
  if (!checksPassed(checks.check_runs))
    problems.push(
      "the engine repository's CI (verify, security) has not passed on the pinned commit",
    );
  return problems;
}

async function main() {
  let pin;
  try {
    pin = parsePin(readFileSync(resolve(root, 'operational-engine/ENGINE-PIN'), 'utf8'));
  } catch (error) {
    console.error(
      `ENGINE-PIN is not valid: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }
  try {
    const problems = await verify(pin);
    if (problems.length > 0) {
      for (const p of problems) console.error(`FAIL  ${p}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      `PASS  ${pin.commit.slice(0, 8)} is on ${pin.branch} of ${pin.repository} and its CI passed.`,
    );
  } catch (error) {
    console.error(
      `FAIL  could not check the pin: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith('verify-pin.mjs')) await main();
