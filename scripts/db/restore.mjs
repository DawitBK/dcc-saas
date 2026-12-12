// Restores a dump INTO A NAMED, EMPTY DATABASE. It never overwrites the live database by itself.
//   node scripts/db/restore.mjs <dumpFile> <targetDatabase> [--execute] [--dump-first] [--backup-dir <folder>]
// Without --execute it only prints what it would do (dry run). Rehearse restores into a scratch
// database (e.g. dcc_restore_check) and verify with: select * from audit_verify();
//
// Platform guard (scripts/db/guard-lib.cjs, docs/devops/DESTRUCTIVE-SCRIPTS.md):
//   - The target must be a new or EMPTY database. A target that already holds tables, or that is one of the configured
//     live databases (DCC_DB_NAME, the names in DCC_DATABASE_URL and DCC_MIGRATE_DATABASE_URL), is refused unless
//     DCC_RESTORE_OVER_LIVE=yes, and then it needs the full guard as well: in a protected setting (production, the mirror,
//     a database called *prod*) I_UNDERSTAND_THIS_DESTROYS=<target name> and a verified dump of the target younger than
//     24 hours (or --dump-first).
//   - In a protected setting even a restore into a new database names its target (I_UNDERSTAND_THIS_DESTROYS).
//   - The row counts of the target before and after are printed.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import guard from './guard-lib.cjs';

const root = resolve(import.meta.dirname, '..', '..');
if (!process.env.DCC_ENV_FILE && existsSync(resolve(root, '.env')))
  process.loadEnvFile(resolve(root, '.env'));

const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [dump, target] = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--backup-dir');
const execute = args.includes('--execute');
const dumpFirst = args.includes('--dump-first');
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
if (!dump || !target || !/^[a-z][a-z0-9_]*$/.test(target))
  stop(
    'Usage: restore.mjs <dumpFile> <targetDatabase> [--execute] [--dump-first] [--backup-dir <folder>]',
  );
if (!existsSync(dump)) stop(`No such file: ${dump}`);

const admin = process.env.DCC_ADMIN_DATABASE_URL;
if (!admin)
  stop('Missing DCC_ADMIN_DATABASE_URL (a superuser, used to create the empty target database).');
const migrateUrl = process.env.DCC_MIGRATE_DATABASE_URL;
if (!migrateUrl) stop('Missing DCC_MIGRATE_DATABASE_URL.');

const live = new Set(
  [
    process.env.DCC_DB_NAME ?? 'dcc_dev',
    guard.databaseOf(migrateUrl),
    process.env.DCC_DATABASE_URL && guard.databaseOf(process.env.DCC_DATABASE_URL),
  ].filter(Boolean),
);
const overLive = process.env.DCC_RESTORE_OVER_LIVE === 'yes';
if (live.has(target) && !overLive)
  stop(
    `"${target}" is the configured live database. Restore into a scratch name first, or set DCC_RESTORE_OVER_LIVE=yes deliberately.`,
  );

const client = new pg.Client({ connectionString: admin });
await client.connect();
const exists =
  (await client.query('select 1 from pg_database where datname = $1', [target])).rowCount > 0;
let before = {};
if (exists) {
  const inTarget = new pg.Client({ connectionString: guard.withDatabase(admin, target) });
  await inTarget.connect();
  before = await guard.rowCounts(inTarget);
  await inTarget.end();
}
console.log(
  guard.describeTarget({
    action: `${execute ? 'RESTORING' : 'DRY RUN: would restore'} ${dump} -> database "${target}"`,
    database: target,
    host: guard.hostOf(admin),
    counts: before,
  }),
);
const occupied = Object.keys(before).length > 0;
if (occupied && !overLive) {
  await client.end();
  stop(
    `Refused: "${target}" already holds ${Object.keys(before).length} tables. Restore into a new or empty database (a second restore into the same database only makes "already exists" errors), or set DCC_RESTORE_OVER_LIVE=yes deliberately.`,
  );
}
if (!execute) {
  await client.end();
  console.log('\nDry run: nothing was changed. Add --execute to restore.');
  process.exit(0);
}

// Restoring over something that exists is the destructive case: the full guard applies to it.
const decision = guard.checkGuard({
  env: process.env,
  database: target,
  execute: occupied,
  dumpFirst,
  backupDir: value('--backup-dir'),
  dumpUrl: guard.withDatabase(admin, target),
});
if (occupied && !decision.ok) {
  for (const p of decision.problems) console.error(p);
  await client.end();
  process.exit(1);
}
if (
  !occupied &&
  guard.isProtected(process.env, target) &&
  process.env.I_UNDERSTAND_THIS_DESTROYS !== target
) {
  await client.end();
  stop(
    `Refused: this is a protected setting. Set I_UNDERSTAND_THIS_DESTROYS=${target} to confirm that "${target}" is the database to restore into.`,
  );
}
if (!exists) await client.query(`create database "${target}" owner dcc_owner`);
await client.end();

const targetUrl = new URL(migrateUrl);
targetUrl.pathname = `/${target}`;
const run = spawnSync(
  'pg_restore',
  ['--no-owner', '--role=dcc_owner', `--dbname=${targetUrl.toString()}`, dump],
  { stdio: 'inherit', windowsHide: true, env: guard.childEnv(process.env) },
);
if (run.status !== 0) process.exit(run.status ?? 1);
const check = new pg.Client({ connectionString: guard.withDatabase(admin, target) });
await check.connect();
const after = await guard.rowCounts(check);
await check.end();
console.log(`restore finished. Rows before -> after:\n${guard.formatDiff(before, after)}`);
console.log('Next: verify the audit chain (docs/devops/BACKUP-AND-RECOVERY.md).');
