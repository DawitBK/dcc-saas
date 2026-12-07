#!/usr/bin/env node
/**
 * One scheduled backup of everything DCC keeps: the database dump (with its manifest and the audit chain head) AND the uploaded pictures and videos.
 *
 *   node scripts/deploy/backup-all.mjs --env <file> --dir <folder> [--keep 42]
 *
 * - The database goes through `scripts/db/backup.mjs` (owner role, so every table and the audit chain are in it).
 * - The media folder (DCC_MEDIA_DIR) is copied beside it, adding only files not already there: media files are never changed after upload.
 * - Only the newest `--keep` dumps (default 42 = a week at one every four hours) are kept; the media copy is never pruned here.
 * - On success it writes `last-success.txt` (an ISO time) in the folder, so a monitor can tell "the backup ran" from "the task exists".
 * It does NOT copy the environment file or the key file (DCC_KEY_FILE): those hold secrets and are backed up by the owner by hand, once, and again
 * whenever they change (docs/devops/BACKUP-AND-RECOVERY.md). A backup holds personal data and the audit trail: store it like production data.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..', '..');

/** Which dumps to delete: every dump (and its manifest) but the newest `keep`. File names carry a sortable UTC stamp. */
export function dumpsToPrune(names, keep) {
  const dumps = names.filter((n) => /^dcc-.*\.dump$/.test(n)).sort();
  const old = dumps.slice(0, Math.max(0, dumps.length - Math.max(1, keep)));
  return old.flatMap((n) => [n, `${n}.manifest.json`]);
}

function main() {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const envFile = value('--env');
  const dir = value('--dir');
  const keep = Number(value('--keep') ?? 42);
  if (!envFile || !dir || !Number.isInteger(keep) || keep < 1) {
    console.error('Usage: backup-all.mjs --env <file> --dir <folder> [--keep 42]');
    process.exitCode = 2;
    return;
  }
  const envPath = resolve(root, envFile);
  if (!existsSync(envPath)) {
    console.error(`No such environment file: ${envPath}`);
    process.exitCode = 2;
    return;
  }
  const env = { ...process.env, ...parseEnv(readFileSync(envPath, 'utf8')), DCC_ENV_FILE: envPath };
  const target = resolve(root, dir);
  const dumps = join(target, 'db');
  mkdirSync(dumps, { recursive: true });

  const db = spawnSync(process.execPath, [resolve(root, 'scripts/db/backup.mjs'), dumps], {
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (db.status !== 0) {
    console.error('The database backup failed. Nothing was recorded as a success.');
    process.exitCode = 1;
    return;
  }

  const media = env.DCC_MEDIA_DIR ? resolve(env.DCC_MEDIA_DIR) : resolve(root, 'var/media');
  if (existsSync(media)) {
    // force:false keeps a file that is already in the copy; errorOnExist:false makes that a skip, not an error.
    cpSync(media, join(target, 'media'), { recursive: true, force: false, errorOnExist: false });
    console.log('media copied.');
  } else
    console.log(
      'media folder not found: nothing to copy (nothing uploaded yet, or DCC_MEDIA_DIR is wrong; the preflight checks it).',
    );

  for (const name of dumpsToPrune(readdirSync(dumps), keep))
    rmSync(join(dumps, name), { force: true });
  writeFileSync(join(target, 'last-success.txt'), `${new Date().toISOString()}\n`);
  console.log('backup complete.');
}

if (process.argv[1]?.endsWith('backup-all.mjs')) main();
