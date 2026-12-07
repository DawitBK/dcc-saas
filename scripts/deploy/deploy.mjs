#!/usr/bin/env node
/**
 * One release, the steps of docs/devops/DEPLOYMENT-AND-ROLLBACK.md in order, stopping at the first one that fails.
 *
 *   node scripts/deploy/deploy.mjs --env <file> --backup-dir <folder> [--dry-run] [--skip-install] [--rollback-on-failure]
 *
 * The mirror keeps its audit second place and sealing key in its scheduled task: add --audit-copy-dir <dir> --audit-key-file <file> (the same values) and the audit
 * steps run the wrapper the task runs. On the mirror (this PC's rehearsal) add --allow-mirror: the web is built with build:mirror and the DCC ports are freed before the supervisors start.
 *
 *   1 preflight (the environment file and what it points at)      6 restart the two processes under the supervisor
 *   2 backup before touching anything                              7 verify: ready, the web address, the audit chain
 *   3 audit chain verify (a mismatch is a security incident)       8 audit checkpoint written and verified
 *   4 install and build                                             9 backup again (the state right after the release)
 *   5 migrations, as the owner role                                10 record: version, time, result
 *
 * `--dry-run` prints the plan and runs nothing. The checkout of the release (the tag) is done by the person before running this: this script
 * deploys the working copy it is in. `--rollback-on-failure` returns to the previous commit and rebuilds when a step AFTER the migrations fails;
 * that is safe because every migration is additive (the previous code runs on the new schema). Deployments are manual and approved by Daniel (D-20).
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..', '..');
const node = process.execPath;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** The ordered plan. Pure: nothing runs here. `phase` says whether a failure can be rolled back by returning to the previous code. */
export function plan({
  envFile,
  backupDir,
  skipInstall = false,
  allowMirror = false,
  buildScript = 'build',
  audit = null,
}) {
  const script = (name, ...args) => ({ cmd: node, args: [join(root, 'scripts', name), ...args] });
  // Production reads the checkpoint places from its environment file, so the audit steps call the checkpoint tool directly. The mirror keeps its second
  // place and sealing key in its scheduled task: with `audit = { copyDir, keyFile }` the steps call the same wrapper that task calls (verify, write, verify).
  const checkpoint = (verb) => ({
    cmd: node,
    args: [join(root, 'portal/backend/dist/platform/audit/checkpoint-cli.js'), verb],
  });
  const wrapper = audit && {
    cmd: 'powershell.exe',
    args: [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(root, 'scripts/windows/run-audit-checkpoint.ps1'),
      '-EnvName',
      envFile,
      '-CopyDir',
      audit.copyDir,
      '-KeyFile',
      audit.keyFile,
    ],
  };
  const steps = [
    {
      name: 'preflight',
      ...script(
        'deploy/preflight.mjs',
        '--env',
        envFile,
        '--connect',
        ...(allowMirror ? ['--allow-mirror'] : []),
      ),
      phase: 'before',
    },
    {
      name: 'backup before',
      ...script('deploy/backup-all.mjs', '--env', envFile, '--dir', backupDir),
      phase: 'before',
    },
    { name: 'audit chain verify', ...(wrapper ?? checkpoint('verify')), phase: 'before' },
  ];
  if (!skipInstall) steps.push({ name: 'install', cmd: npm, args: ['ci'], phase: 'before' });
  steps.push(
    { name: 'build', cmd: npm, args: ['run', buildScript], phase: 'before' },
    { name: 'migrations', cmd: npm, args: ['run', 'db:migrate'], phase: 'migrated' },
    {
      name: 'restart',
      ...script('deploy/restart.mjs', '--env', envFile, ...(allowMirror ? ['--free-ports'] : [])),
      phase: 'migrated',
    },
    { name: 'verify', ...script('deploy/verify-release.mjs', '--env', envFile), phase: 'migrated' },
    ...(wrapper
      ? [{ name: 'audit checkpoint and verify', ...wrapper, phase: 'migrated' }]
      : [
          { name: 'audit checkpoint', ...checkpoint('write'), phase: 'migrated' },
          { name: 'audit verify again', ...checkpoint('verify'), phase: 'migrated' },
        ]),
    {
      name: 'backup after',
      ...script('deploy/backup-all.mjs', '--env', envFile, '--dir', backupDir),
      phase: 'migrated',
    },
  );
  return steps;
}

const git = (...args) =>
  spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).stdout.trim();

function record(logDir, entry) {
  mkdirSync(logDir, { recursive: true });
  appendFileSync(join(logDir, 'deployments.log'), `${JSON.stringify(entry)}\n`);
}

function main() {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const flag = (name) => args.includes(name);
  const envFile = value('--env');
  const backupDir = value('--backup-dir');
  if (!envFile || !backupDir) {
    console.error(
      'Usage: deploy.mjs --env <file> --backup-dir <folder> [--dry-run] [--skip-install] [--rollback-on-failure]',
    );
    process.exitCode = 2;
    return;
  }
  const envPath = resolve(root, envFile);
  if (!existsSync(envPath)) {
    console.error(`No such environment file: ${envPath}`);
    process.exitCode = 2;
    return;
  }
  const steps = plan({
    envFile: envPath,
    backupDir: resolve(root, backupDir),
    skipInstall: flag('--skip-install'),
    allowMirror: flag('--allow-mirror'),
    buildScript: value('--build-script') ?? (flag('--allow-mirror') ? 'build:mirror' : 'build'),
    audit:
      value('--audit-copy-dir') && value('--audit-key-file')
        ? { copyDir: value('--audit-copy-dir'), keyFile: value('--audit-key-file') }
        : null,
  });
  if (flag('--dry-run')) {
    steps.forEach((s, i) =>
      console.log(
        `${String(i + 1).padStart(2)}. ${s.name.padEnd(20)} ${s.cmd === node ? 'node' : s.cmd} ${s.args.map((a) => (a.startsWith(root) ? a.slice(root.length + 1) : a)).join(' ')}`,
      ),
    );
    console.log('\nDry run: nothing was executed.');
    return;
  }

  const env = { ...process.env, ...parseEnv(readFileSync(envPath, 'utf8')), DCC_ENV_FILE: envPath };
  const logDir = resolve(root, env.DCC_LOG_DIR || 'var/logs');
  const previous = git('rev-parse', 'HEAD');
  const startedAt = new Date().toISOString();
  let migrated = false;
  for (const [i, step] of steps.entries()) {
    console.log(`\n== ${i + 1}/${steps.length} ${step.name}`);
    const result = spawnSync(step.cmd, step.args, {
      cwd: root,
      env,
      stdio: 'inherit',
      windowsHide: true,
      shell: step.cmd.endsWith('.cmd'),
    });
    if (step.phase === 'migrated') migrated = true;
    if (result.status !== 0) {
      console.error(
        `\nSTOPPED at "${step.name}". ${migrated ? 'The migrations had run: the previous code works on the new schema (every migration is additive).' : 'Nothing was changed yet.'}`,
      );
      record(logDir, { at: startedAt, commit: previous, result: 'failed', step: step.name });
      if (migrated && flag('--rollback-on-failure')) {
        console.error(
          `Rolling back to ${previous.slice(0, 8)}: stop, check out, install, build, start, verify.`,
        );
        const back = [
          [node, [join(root, 'scripts/deploy/start.mjs'), 'stop', '--env', envPath]],
          ['git', ['checkout', '--detach', previous]],
          [npm, ['ci']],
          [npm, ['run', 'build']],
          [node, [join(root, 'scripts/deploy/restart.mjs'), '--env', envPath]],
          [node, [join(root, 'scripts/deploy/verify-release.mjs'), '--env', envPath]],
        ];
        for (const [cmd, a] of back)
          if (
            spawnSync(cmd, a, {
              cwd: root,
              env,
              stdio: 'inherit',
              windowsHide: true,
              shell: cmd.endsWith('.cmd'),
            }).status !== 0
          ) {
            console.error(
              'The rollback itself stopped. Follow "Rollback" in docs/devops/DEPLOYMENT-AND-ROLLBACK.md by hand; the pre-deployment backup is in the backup folder.',
            );
            break;
          }
        record(logDir, { at: new Date().toISOString(), commit: previous, result: 'rolled-back' });
      } else if (migrated)
        console.error(
          'Re-run with --rollback-on-failure, or follow "Rollback" in docs/devops/DEPLOYMENT-AND-ROLLBACK.md.',
        );
      process.exitCode = 1;
      return;
    }
  }
  record(logDir, { at: startedAt, from: previous, to: git('rev-parse', 'HEAD'), result: 'ok' });
  console.log('\nRelease deployed and verified. Recorded in deployments.log.');
}

if (process.argv[1]?.endsWith('deploy.mjs')) main();
