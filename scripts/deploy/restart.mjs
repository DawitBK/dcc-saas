#!/usr/bin/env node
/**
 * Restarts the two DCC processes after a release: ends both supervisors and their processes, then starts them again the way this machine
 * starts them. On the server that is the scheduled tasks DCC-Backend and DCC-Web (registered by scripts/windows/register-dcc-tasks.ps1), so that
 * what runs after a release is exactly what runs after a reboot. On a machine without those tasks (the mirror, a developer computer) it starts
 * the supervisors directly, hidden.
 *
 *   node scripts/deploy/restart.mjs --env <file>
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..', '..');
const start = resolve(root, 'scripts/deploy/start.mjs');

/** The process ids listening on any of these ports, read from `netstat -ano` text (Windows and Linux formats). Pure, so it can be tested. */
export function listeningPids(netstatText, ports) {
  const wanted = new Set(ports.map(String));
  const pids = new Set();
  for (const line of netstatText.split(/\r?\n/)) {
    if (!/LISTEN/i.test(line)) continue;
    const parts = line.trim().split(/\s+/);
    const local = parts[1] ?? '';
    const port = local.slice(local.lastIndexOf(':') + 1);
    const pid = parts[parts.length - 1];
    if (wanted.has(port) && /^\d+$/.test(pid) && pid !== '0') pids.add(pid);
  }
  return [...pids];
}

/** True when the scheduled task exists (Windows only). */
export function taskExists(name, run = spawnSync) {
  if (process.platform !== 'win32') return false;
  return run('schtasks', ['/Query', '/TN', name], { windowsHide: true }).status === 0;
}

function main() {
  const args = process.argv.slice(2);
  const file = args[args.indexOf('--env') + 1];
  if (!file || file.startsWith('--')) {
    console.error('Usage: restart.mjs --env <file> [--free-ports]');
    process.exitCode = 2;
    return;
  }
  const envFile = resolve(root, file);
  const run = (cmd, a) => spawnSync(cmd, a, { stdio: 'inherit', windowsHide: true });
  run(process.execPath, [start, 'stop', '--env', envFile]);
  // --free-ports: on the mirror and on a developer computer the processes were started by another script, not by our supervisor. End whatever still
  // listens on the API and web ports of THIS environment file (never any other port), so the supervisor can take them. Never used on the server.
  if (args.includes('--free-ports')) {
    const env = parseEnv(readFileSync(envFile, 'utf8'));
    const ports = [env.DCC_API_PORT ?? '7716', env.DCC_WEB_PORT ?? '7717'];
    const listing =
      spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
    for (const pid of listeningPids(listing, ports)) {
      console.log(`Ending the process ${pid} that still listens on ${ports.join(' or ')}.`);
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/PID', pid, '/T', '/F'], { windowsHide: true });
      else process.kill(Number(pid), 'SIGTERM');
    }
  }
  if (taskExists('DCC-Backend') && taskExists('DCC-Web')) {
    for (const name of ['DCC-Backend', 'DCC-Web']) {
      const result = run('schtasks', ['/Run', '/TN', name]);
      if (result.status !== 0) {
        console.error(`Could not start the task ${name}.`);
        process.exitCode = 1;
        return;
      }
    }
    console.log('Started through the scheduled tasks DCC-Backend and DCC-Web.');
  } else {
    console.log('No scheduled tasks here: starting the supervisors directly.');
    process.exitCode = run(process.execPath, [start, 'all', '--env', envFile]).status ?? 1;
  }
}

if (process.argv[1]?.endsWith('restart.mjs')) main();
