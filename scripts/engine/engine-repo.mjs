#!/usr/bin/env node
/**
 * The engine is OUR code in its own repository, DawitBK/postiz-app, cloned at operational-engine/postiz-app, exactly as GMS and DMS are
 * repositories of their own checked out inside the company repository. This tool keeps the clone and the remote in step and records which
 * commit of the engine DCC is tested against (operational-engine/ENGINE-PIN), so a pull is never an accident.
 *
 *   node scripts/engine/engine-repo.mjs status      branch, uncommitted work, ahead/behind the remote, and the pin
 *   node scripts/engine/engine-repo.mjs clone       clone the remote here (base branch postiz-develop) when the folder is missing
 *   node scripts/engine/engine-repo.mjs sync        fetch, then fast-forward the current branch; never merges, never overwrites uncommitted work
 *   node scripts/engine/engine-repo.mjs push        push the current branch to the remote (never postiz-develop or main directly, never forced)
 *   node scripts/engine/engine-repo.mjs pin         record the commit of origin/postiz-develop that DCC is tested against (after its pull request merged)
 *   node scripts/engine/engine-repo.mjs image       build the engine image for the pinned commit: dcc-postiz:<first 8 of the pin>
 *
 * Rules (the same as every other repository of ours): work on a branch, open a pull request into postiz-develop, CI must be green, then merge.
 * A pull from the remote is treated as a change: `sync`, run the engine's tests (CI did), then `pin`, and commit the new ENGINE-PIN in DCC.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
export const REPOSITORY = 'DawitBK/postiz-app';
export const BASE_BRANCH = 'postiz-develop';
export const PROTECTED = [BASE_BRANCH, 'main'];
const dir = resolve(process.env.ENGINE_DIR ?? resolve(root, 'operational-engine/postiz-app'));
const pinFile = resolve(root, 'operational-engine/ENGINE-PIN');

/** The pin file is JSON with exactly these fields; anything else is refused so a typo cannot pass. */
export function parsePin(text) {
  const pin = JSON.parse(text);
  if (pin.repository !== REPOSITORY)
    throw new Error(`ENGINE-PIN names "${pin.repository}", expected ${REPOSITORY}`);
  if (pin.branch !== BASE_BRANCH)
    throw new Error(`ENGINE-PIN names the branch "${pin.branch}", expected ${BASE_BRANCH}`);
  if (!/^[0-9a-f]{40}$/.test(pin.commit ?? ''))
    throw new Error('ENGINE-PIN commit is not a full 40-character commit id');
  return pin;
}

/** Whether a pin may be recorded: only a clean clone sitting exactly on the remote's integration branch (merged, reviewed, CI'd). */
export function canPin({ clean, head, remoteBaseHead }) {
  if (!clean)
    return 'The engine clone has uncommitted work. Commit it on a branch and merge it first.';
  if (!remoteBaseHead) return `The remote branch ${BASE_BRANCH} is not known here. Run sync first.`;
  if (head !== remoteBaseHead)
    return `The clone is not at the tip of origin/${BASE_BRANCH}. Merge your pull request, then check out ${BASE_BRANCH} and sync.`;
  return null;
}

/** Whether a push is allowed from this branch. */
export function canPush(branch) {
  if (!branch) return 'The engine clone is not on a branch.';
  if (PROTECTED.includes(branch))
    return `${branch} only changes through a merged pull request; push a work branch instead.`;
  return null;
}

/** "3\t1" from `git rev-list --left-right --count` to { behind, ahead }. */
export function parseAheadBehind(text) {
  const [behind, ahead] = text.trim().split(/\s+/).map(Number);
  return { behind: behind || 0, ahead: ahead || 0 };
}

const git = (...args) =>
  spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true });
const out = (...args) => (git(...args).stdout ?? '').trim();

function ensureClone() {
  if (!existsSync(resolve(dir, '.git'))) {
    console.error(`No engine clone at ${dir}. Run: node scripts/engine/engine-repo.mjs clone`);
    process.exitCode = 1;
    return false;
  }
  const remote = out('remote', 'get-url', 'origin');
  if (!remote.includes(REPOSITORY)) {
    console.error(`The clone's origin is "${remote}", expected ${REPOSITORY}. Not touching it.`);
    process.exitCode = 1;
    return false;
  }
  return true;
}

function status() {
  if (!ensureClone()) return;
  git('fetch', '--quiet', 'origin');
  const branch = out('branch', '--show-current');
  const dirty = out('status', '--porcelain').split('\n').filter(Boolean).length;
  console.log(`Engine clone:  ${dir}`);
  console.log(`Remote:        ${REPOSITORY}`);
  console.log(
    `Branch:        ${branch || '(detached)'}   commit ${out('rev-parse', '--short', 'HEAD')}`,
  );
  console.log(`Uncommitted:   ${dirty === 0 ? 'none' : `${dirty} file(s)`}`);
  if (branch && out('rev-parse', '--verify', '--quiet', `origin/${branch}`)) {
    const { behind, ahead } = parseAheadBehind(
      out('rev-list', '--left-right', '--count', `origin/${branch}...HEAD`),
    );
    console.log(`Against origin/${branch}:  ${ahead} ahead, ${behind} behind`);
  } else console.log(`Against origin: this branch is not on the remote yet (push it)`);
  if (existsSync(pinFile)) {
    const pin = parsePin(readFileSync(pinFile, 'utf8'));
    const same = out('rev-parse', 'HEAD') === pin.commit;
    const known = git('cat-file', '-e', `${pin.commit}^{commit}`).status === 0;
    console.log(
      `DCC is tested against: ${pin.commit.slice(0, 8)} on ${pin.branch}${same ? '  (this clone is at it)' : known ? '  (this clone is elsewhere)' : '  (not in this clone: run sync)'}`,
    );
  } else console.log('No ENGINE-PIN yet (operational-engine/ENGINE-PIN).');
}

function sync() {
  if (!ensureClone()) return;
  if (out('status', '--porcelain')) {
    console.error(
      'The engine clone has uncommitted work. Commit or stash it first; sync never overwrites it.',
    );
    process.exitCode = 1;
    return;
  }
  const before = out('rev-parse', 'HEAD');
  const fetched = git('fetch', 'origin');
  if (fetched.status !== 0) return void ((process.exitCode = 1), console.error(fetched.stderr));
  const branch = out('branch', '--show-current');
  if (!branch || !out('rev-parse', '--verify', '--quiet', `origin/${branch}`)) {
    console.log('Fetched. This branch has no remote counterpart to fast-forward.');
    return;
  }
  const pulled = git('merge', '--ff-only', `origin/${branch}`);
  if (pulled.status !== 0) {
    console.error(
      `Cannot fast-forward ${branch}: it has commits the remote does not (push them) or the histories differ.\n${pulled.stderr.trim()}`,
    );
    process.exitCode = 1;
    return;
  }
  const after = out('rev-parse', 'HEAD');
  console.log(
    before === after
      ? 'Already up to date.'
      : `Updated ${branch}: ${before.slice(0, 8)} -> ${after.slice(0, 8)}\n${out('log', '--oneline', `${before}..${after}`)}`,
  );
  if (branch === BASE_BRANCH && before !== after)
    console.log(
      'The engine changed. When satisfied: node scripts/engine/engine-repo.mjs pin, and commit ENGINE-PIN in DCC.',
    );
}

function push() {
  if (!ensureClone()) return;
  const branch = out('branch', '--show-current');
  const refusal = canPush(branch);
  if (refusal) {
    console.error(refusal);
    process.exitCode = 1;
    return;
  }
  process.exitCode =
    spawnSync('git', ['-C', dir, 'push', '-u', 'origin', branch], {
      stdio: 'inherit',
      windowsHide: true,
    }).status ?? 1;
}

function pin() {
  if (!ensureClone()) return;
  git('fetch', '--quiet', 'origin');
  const refusal = canPin({
    clean: !out('status', '--porcelain'),
    head: out('rev-parse', 'HEAD'),
    remoteBaseHead: out('rev-parse', '--verify', '--quiet', `origin/${BASE_BRANCH}`),
  });
  if (refusal) {
    console.error(refusal);
    process.exitCode = 1;
    return;
  }
  const commit = out('rev-parse', 'HEAD');
  writeFileSync(
    pinFile,
    `${JSON.stringify({ repository: REPOSITORY, branch: BASE_BRANCH, commit }, null, 2)}\n`,
  );
  console.log(`Pinned ${commit.slice(0, 8)} in operational-engine/ENGINE-PIN. Commit it in DCC.`);
}

function clone() {
  if (existsSync(resolve(dir, '.git'))) {
    console.log(`Already cloned at ${dir}.`);
    return;
  }
  const result = spawnSync(
    'git',
    ['clone', '--branch', BASE_BRANCH, `https://github.com/${REPOSITORY}.git`, dir],
    { stdio: 'inherit', windowsHide: true },
  );
  if (result.status !== 0) return void (process.exitCode = 1);
  if (existsSync(pinFile)) {
    const pin = parsePin(readFileSync(pinFile, 'utf8'));
    const checkout = git('checkout', '--detach', pin.commit);
    console.log(
      checkout.status === 0
        ? `Checked out the pinned commit ${pin.commit.slice(0, 8)}.`
        : 'Cloned; the pinned commit is not reachable yet, staying on the branch tip.',
    );
  }
}

function image() {
  if (!ensureClone()) return;
  const pinned = parsePin(readFileSync(pinFile, 'utf8')).commit;
  if (out('rev-parse', 'HEAD') !== pinned) {
    console.error(
      `The clone is not at the pinned commit ${pinned.slice(0, 8)}. Check it out (or sync, then pin) before building.`,
    );
    process.exitCode = 1;
    return;
  }
  const version = readFileSync(resolve(root, 'operational-engine/VERSION'), 'utf8').trim();
  const tag = `dcc-postiz:${pinned.slice(0, 8)}`;
  console.log(`Building ${tag} (about 15 minutes) ...`);
  process.exitCode =
    spawnSync(
      'docker',
      [
        'build',
        '-f',
        'Dockerfile.dev',
        '--build-arg',
        `NEXT_PUBLIC_VERSION=${version}`,
        '-t',
        tag,
        '.',
      ],
      { cwd: dir, stdio: 'inherit', windowsHide: true },
    ).status ?? 1;
}

if (process.argv[1]?.endsWith('engine-repo.mjs')) {
  const command = process.argv[2];
  const run = { status, sync, push, pin, clone, image }[command];
  if (!run) {
    console.error('Usage: engine-repo.mjs status | clone | sync | push | pin | image');
    process.exitCode = 2;
  } else run();
}
