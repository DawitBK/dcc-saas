#!/usr/bin/env node
/**
 * Starts, stops and reports the two DCC processes under the Group's supervisor (restart on exit, restart a hung one, one copy only).
 *
 *   node scripts/deploy/start.mjs backend --env <file>     the API (port DCC_API_PORT)
 *   node scripts/deploy/start.mjs web --env <file>         the web app (port DCC_WEB_PORT)
 *   node scripts/deploy/start.mjs all --env <file>         both, hidden, then returns
 *   node scripts/deploy/start.mjs stop                     ends both supervisors AND their processes (killing only a process just brings it back)
 *   node scripts/deploy/start.mjs status                   what each supervisor last did
 *
 * `scripts/supervisor/` is a copy of the supervisor SSO already runs in production (SSO/deploy/supervise*.cjs): never edit the copy.
 * The environment file is the server's own, outside the repository. Logs, locks and state go to DCC_LOG_DIR (default `var/logs` here).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..', '..');
const supervisor = resolve(root, 'scripts/supervisor/supervise.cjs');

export const NAMES = { backend: 'dcc-backend', web: 'dcc-web' };

/** The supervisor's arguments for one process. Pure, so it can be tested without starting anything. */
export function superviseArgs(which, envFile, logDir) {
  const common = [
    '--cwd',
    root,
    '--log-dir',
    logDir,
    '--env-file',
    envFile,
    '--env',
    `DCC_ENV_FILE=${envFile}`,
  ];
  if (which === 'backend')
    return [
      supervisor,
      '--name',
      NAMES.backend,
      ...common,
      '--env',
      'NODE_ENV=production',
      // Liveness only, on purpose: a database outage must not make the supervisor restart-loop an API that is correctly waiting for it.
      '--health',
      'http://{HOST}:{DCC_API_PORT}/api/health/live',
      '--',
      // The supervisor reads the env file only for its probe: the process loads it itself, through the loader every DCC command uses.
      process.execPath,
      'scripts/run-with-env.mjs',
      envFile,
      process.execPath,
      'portal/backend/dist/main.js',
    ];
  if (which === 'web')
    return [
      supervisor,
      '--name',
      NAMES.web,
      ...common,
      '--env',
      'NODE_ENV=production',
      // The web process reads the API address and base path at BUILD time; the start only chooses the port.
      '--health',
      // Any answer below 500 counts as alive (the base path makes `/` a 404, which still proves the process answers).
      'http://{HOST}:{DCC_WEB_PORT}/',
      '--',
      process.execPath,
      'scripts/run-with-env.mjs',
      envFile,
      process.execPath,
      'portal/frontend/scripts/run-next.mjs',
      'start',
    ];
  throw new Error(`unknown process "${which}"`);
}

function resolveEnvFile(file) {
  if (!file)
    throw new Error('--env <file> is needed (the server environment file, outside the repository)');
  const path = resolve(root, file);
  if (!existsSync(path)) throw new Error(`No such environment file: ${path}`);
  return path;
}

function logDirOf(envFile) {
  const env = parseEnv(readFileSync(envFile, 'utf8'));
  return resolve(root, env.DCC_LOG_DIR || 'var/logs');
}

function launch(which, envFile, { detached }) {
  const logDir = logDirOf(envFile);
  const args = superviseArgs(which, envFile, logDir);
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: detached ? 'ignore' : 'inherit',
    detached,
    windowsHide: true,
  });
  if (detached) child.unref();
  return child;
}

function stopAll(envFile) {
  const logDir = envFile ? logDirOf(envFile) : resolve(root, 'var/logs');
  for (const name of Object.values(NAMES)) {
    const result = spawnSync(
      process.execPath,
      [supervisor, '--stop', name, '--cwd', root, '--log-dir', logDir],
      { encoding: 'utf8', windowsHide: true },
    );
    console.log(`${name}: ${(result.stdout || result.stderr || '').trim() || 'done'}`);
  }
}

function status(envFile) {
  const logDir = envFile ? logDirOf(envFile) : resolve(root, 'var/logs');
  for (const name of Object.values(NAMES)) {
    const file = resolve(logDir, `supervisor-${name}.json`);
    if (!existsSync(file)) {
      console.log(`${name}: no state file (never started here, or logs are elsewhere)`);
      continue;
    }
    const state = JSON.parse(readFileSync(file, 'utf8'));
    console.log(`${name}: ${JSON.stringify(state)}`);
  }
}

export function main(argv) {
  const [command, ...rest] = argv;
  const flag = rest.indexOf('--env');
  const file = flag >= 0 ? rest[flag + 1] : undefined;
  try {
    if (command === 'backend' || command === 'web') {
      launch(command, resolveEnvFile(file), { detached: false });
    } else if (command === 'all') {
      const envFile = resolveEnvFile(file);
      launch('backend', envFile, { detached: true });
      launch('web', envFile, { detached: true });
      console.log(
        'Both supervisors started (hidden). `node scripts/deploy/start.mjs status` shows them; `stop` ends them.',
      );
    } else if (command === 'stop') stopAll(file ? resolveEnvFile(file) : undefined);
    else if (command === 'status') status(file ? resolveEnvFile(file) : undefined);
    else {
      console.error(
        'Usage: start.mjs backend|web|all --env <file>  |  stop  |  status  (--env optional for the last two)',
      );
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}

if (process.argv[1]?.endsWith('start.mjs')) main(process.argv.slice(2));
