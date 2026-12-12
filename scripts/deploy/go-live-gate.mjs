#!/usr/bin/env node
/**
 * The go-live gate: one command that answers "may the first real network be connected?" (premortem PM-01, PM-02, PM-06).
 *
 *   node scripts/deploy/go-live-gate.mjs --env <file> [--public]
 *
 * It runs the preflight in its strict reading (`--connect --go-live`) and then the release verification (`--go-live`, with `--public` when the
 * server can reach its own public address). Every line must be PASS. It changes nothing and prints no value from the file. See docs/devops/GO-LIVE-GATE.md.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export function gateSteps(args) {
  const at = args.indexOf('--env');
  const env = at >= 0 ? args[at + 1] : undefined;
  if (!env) throw new Error('Usage: go-live-gate.mjs --env <file> [--public]');
  const pub = args.includes('--public');
  return [
    {
      name: 'preflight (strict)',
      script: 'preflight.mjs',
      args: ['--env', env, '--connect', '--go-live'],
    },
    {
      name: 'release verification (strict)',
      script: 'verify-release.mjs',
      args: ['--env', env, '--go-live', ...(pub ? ['--public'] : [])],
    },
  ];
}

function main() {
  let steps;
  try {
    steps = gateSteps(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
    return;
  }
  let failed = false;
  for (const step of steps) {
    console.log(`\n== ${step.name} ==`);
    const r = spawnSync(process.execPath, [resolve(here, step.script), ...step.args], {
      stdio: 'inherit',
      windowsHide: true,
    });
    if (r.status !== 0) failed = true;
  }
  console.log(failed ? '\nGO-LIVE GATE: NOT READY' : '\nGO-LIVE GATE: every line passed');
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1]?.endsWith('go-live-gate.mjs')) main();
