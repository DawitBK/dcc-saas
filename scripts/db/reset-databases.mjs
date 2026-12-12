// DESTROYS databases: drops the DCC development and test databases and creates them again, empty.
// (This used to be `bootstrap.mjs --reset`, a name that read like setup. That flag now refuses and points here.)
//
//   node scripts/db/reset-databases.mjs [--database <name>] [--execute] [--dump-first] [--backup-dir <folder>]
//
// Without --execute it is a dry run: it prints each database, its host and its row counts, and changes nothing.
// In a protected setting (production, the mirror, a database called *prod*) it also needs
// I_UNDERSTAND_THIS_DESTROYS=<the database name> and a verified dump younger than 24 hours (or --dump-first), and it
// resets one named database at a time (--database is required there). The rules live in scripts/db/guard-lib.cjs.
// Needs a superuser URL (DCC_ADMIN_DATABASE_URL), like bootstrap.mjs.
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import guard from './guard-lib.cjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!process.env.DCC_ENV_FILE && existsSync(resolve(root, '.env')))
  process.loadEnvFile(resolve(root, '.env'));

const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const execute = args.includes('--execute');
const dumpFirst = args.includes('--dump-first');
const backupDir = value('--backup-dir');
const only = value('--database');
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const adminUrl = process.env.DCC_ADMIN_DATABASE_URL;
if (!adminUrl) stop('Missing DCC_ADMIN_DATABASE_URL. Copy .env.example to .env and fill it in.');
const ident = (s) => '"' + s.replaceAll('"', '""') + '"';

const named = only
  ? [only]
  : [process.env.DCC_DB_NAME ?? 'dcc_dev', process.env.DCC_TEST_DB_NAME ?? 'dcc_test'];
for (const db of named) if (!/^[a-z][a-z0-9_]*$/.test(db)) stop(`Bad database name: ${db}`);
const adminHost = guard.hostOf(adminUrl);
if (!only && named.some((db) => guard.isProtected(process.env, db)))
  stop(
    'Refused: in a protected setting (production, the mirror, a database called *prod*) name the one database to reset with --database <name>.',
  );

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();

/** Row counts of a database, or null when it does not exist. */
async function countsOf(db) {
  const exists =
    (await admin.query('select 1 from pg_database where datname = $1', [db])).rowCount > 0;
  if (!exists) return null;
  const client = new pg.Client({ connectionString: guard.withDatabase(adminUrl, db) });
  await client.connect();
  try {
    return await guard.rowCounts(client);
  } finally {
    await client.end();
  }
}

let refused = false;
for (const db of named) {
  const before = await countsOf(db);
  console.log(
    before
      ? guard.describeTarget({
          action: `${execute ? 'WILL DROP AND RECREATE' : 'DRY RUN: would drop and recreate'} the database "${db}" and everything in it`,
          database: db,
          host: adminHost,
          counts: before,
        })
      : `database "${db}" on ${adminHost}: does not exist, it would only be created`,
  );
  const decision = guard.checkGuard({
    env: process.env,
    database: db,
    // A database that does not exist has nothing to protect.
    execute: execute && before !== null,
    dumpFirst,
    backupDir,
    dumpUrl: guard.withDatabase(adminUrl, db),
  });
  if (!execute) continue;
  if (before !== null && !decision.ok) {
    for (const p of decision.problems) console.error(p);
    refused = true;
    continue;
  }
  if (decision.dump) console.log(`  verified dump in hand: ${decision.dump.file}`);
  await admin.query(`DROP DATABASE IF EXISTS ${ident(db)} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${ident(db)} OWNER dcc_owner`);
  await admin.query(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${ident(db)} TO dcc_app, dcc_owner`);
  const inDb = new pg.Client({ connectionString: guard.withDatabase(adminUrl, db) });
  await inDb.connect();
  await inDb.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await inDb.query('GRANT USAGE ON SCHEMA public TO dcc_app');
  await inDb.query('GRANT ALL ON SCHEMA public TO dcc_owner');
  await inDb.end();
  const after = (await countsOf(db)) ?? {};
  console.log(
    `database ${db}: dropped and recreated empty. Rows before -> after:\n${guard.formatDiff(before ?? {}, after)}`,
  );
}
await admin.end();
if (refused) process.exit(1);
if (!execute) console.log('\nDry run: nothing was changed. Add --execute to do it.');
