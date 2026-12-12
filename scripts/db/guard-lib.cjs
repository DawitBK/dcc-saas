'use strict';
/**
 * The platform guard for every script that destroys or overwrites database data (owner order 2026-12-09: the same rules as the
 * other Group systems). One library, used by `reset-databases.mjs`, `restore.mjs`, `seed-sample-data.mjs`, the backend's
 * `seed.ts` and the idempotency retention command, so the rules cannot drift between scripts.
 *
 * What it enforces:
 *   - A deleting script is a DRY RUN until `--execute` is given: it prints the database, the host and the row counts it
 *     would touch, and changes nothing.
 *   - In a PROTECTED setting (DCC_ENVIRONMENT production or mirror, NODE_ENV production, or a database whose name says
 *     "prod") it also refuses unless
 *       1. `I_UNDERSTAND_THIS_DESTROYS` equals the actual database name, and
 *       2. a verified pg_dump of that database, newer than 24 hours, is in BACKUP_DIR (or `--backup-dir`), or
 *          `--dump-first` makes one now and verifies it.
 *     "Verified" means: the manifest exists, its size and SHA-256 match the file, and `pg_restore --list` can read it
 *     and names this database.
 *   - Row counts before and after are printed.
 *
 * Plain CommonJS so that the .mjs scripts and the backend's TypeScript commands can both load it.
 */
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readdirSync, readFileSync, statSync } = require('node:fs');
const { join, resolve } = require('node:path');

const MAX_DUMP_AGE_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

/** development | mirror | production, the same rule as the backend's config. */
function environmentOf(env) {
  return env.DCC_ENVIRONMENT || (env.NODE_ENV === 'production' ? 'production' : 'development');
}

/**
 * True where the data matters: production, the mirror (the live server runs DCC as a mirror until two-factor sign-in is
 * switched on, and its database is `dccprod`), NODE_ENV=production, or any database whose name says "prod".
 */
function isProtected(env, database) {
  const environment = environmentOf(env);
  return (
    environment === 'production' ||
    environment === 'mirror' ||
    env.NODE_ENV === 'production' ||
    /prod/i.test(database ?? '')
  );
}

function databaseOf(url) {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

function hostOf(url) {
  const u = new URL(url);
  return `${u.hostname}:${u.port || '5432'}`;
}

function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/** The PostgreSQL client tools, from DCC_PG_BIN when set (the folder that holds pg_dump), else from the PATH. */
function childEnv(env) {
  if (!env.DCC_PG_BIN) return env;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  return { ...env, [key]: `${env.DCC_PG_BIN}${require('node:path').delimiter}${env[key] ?? ''}` };
}

/** `pg_restore --list` of a custom-format dump: can it be read, and which database was it taken from? */
function listDumpWithPgRestore(file, env = process.env) {
  const r = spawnSync('pg_restore', ['--list', file], {
    encoding: 'utf8',
    windowsHide: true,
    env: childEnv(env),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error || r.status !== 0)
    return {
      ok: false,
      reason: `pg_restore could not read it (${r.error?.message ?? r.stderr?.trim() ?? 'exit ' + r.status})`,
    };
  const named = /^;\s+dbname: (.+)$/m.exec(r.stdout);
  return { ok: true, database: named ? named[1].trim() : null };
}

function sha256Of(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/**
 * Looks in `dir` for the newest dump of `database` that is younger than `maxAgeHours` AND verifies.
 * Returns { ok: true, file, takenAt, ageHours } or { ok: false, reason } naming why the candidates were refused.
 */
function findFreshDump(dir, options = {}) {
  const {
    database,
    now = new Date(),
    maxAgeHours = MAX_DUMP_AGE_HOURS,
    listDump = (file) => listDumpWithPgRestore(file, options.env ?? process.env),
  } = options;
  if (!dir || !existsSync(dir))
    return { ok: false, reason: `the backup folder ${dir ?? '(not set)'} does not exist` };
  const dumps = readdirSync(dir)
    .filter((n) => /^dcc-.*\.dump$/.test(n))
    .sort()
    .reverse();
  if (dumps.length === 0) return { ok: false, reason: `no dcc-*.dump file in ${dir}` };
  const why = [];
  for (const name of dumps) {
    const file = join(dir, name);
    const manifestFile = `${file}.manifest.json`;
    if (!existsSync(manifestFile)) {
      why.push(`${name}: no manifest`);
      continue;
    }
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    } catch {
      why.push(`${name}: the manifest is not readable`);
      continue;
    }
    const takenAt = new Date(manifest.takenAt);
    if (Number.isNaN(takenAt.getTime())) {
      why.push(`${name}: the manifest has no valid time`);
      continue;
    }
    const ageHours = (now.getTime() - takenAt.getTime()) / HOUR_MS;
    if (ageHours > maxAgeHours) {
      why.push(`${name}: ${ageHours.toFixed(1)} hours old (limit ${maxAgeHours})`);
      continue;
    }
    if (ageHours < -0.1) {
      why.push(`${name}: dated in the future`);
      continue;
    }
    if (statSync(file).size !== manifest.bytes || sha256Of(file) !== manifest.sha256) {
      why.push(`${name}: size or SHA-256 does not match its manifest`);
      continue;
    }
    const listed = listDump(file);
    if (!listed.ok) {
      why.push(`${name}: ${listed.reason}`);
      continue;
    }
    if (database && listed.database !== database) {
      why.push(
        `${name}: it is a dump of "${listed.database ?? 'an unknown database'}", not "${database}"`,
      );
      continue;
    }
    return { ok: true, file, takenAt, ageHours };
  }
  return { ok: false, reason: why.join('; ') };
}

/** Takes a dump of `url` into `dir` with scripts/db/backup.mjs and verifies it. */
function makeVerifiedDump({
  env = process.env,
  url,
  dir,
  database,
  root = resolve(__dirname, '..', '..'),
}) {
  mkdirSync(dir, { recursive: true });
  const r = spawnSync(process.execPath, [resolve(root, 'scripts', 'db', 'backup.mjs'), dir], {
    env: {
      ...childEnv(env),
      DCC_MIGRATE_DATABASE_URL: url,
      DCC_ENV_FILE: env.DCC_ENV_FILE || 'none',
    },
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0)
    return {
      ok: false,
      reason: `the dump failed: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}`,
    };
  const found = findFreshDump(dir, { database, maxAgeHours: 0.25, env });
  return found.ok
    ? found
    : { ok: false, reason: `the dump was written but did not verify: ${found.reason}` };
}

/** { table: rowCount } for every table of the public schema, counted exactly. `client` is a connected pg client. */
async function rowCounts(client) {
  const tables = await client.query(
    `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`,
  );
  const counts = {};
  for (const { table_name: name } of tables.rows) {
    const n = await client.query(`select count(*)::text as n from "${name.replaceAll('"', '""')}"`);
    counts[name] = Number(n.rows[0].n);
  }
  return counts;
}

const totalOf = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/** One line per table that holds rows, and the total. */
function formatCounts(counts) {
  const rows = Object.entries(counts).filter(([, n]) => n > 0);
  const lines = rows.map(([t, n]) => `    ${t}: ${n}`);
  return [
    ...lines,
    `    total: ${totalOf(counts)} rows in ${Object.keys(counts).length} tables`,
  ].join('\n');
}

/** Before and after, only the tables that changed. */
function formatDiff(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const lines = names
    .filter((t) => (before[t] ?? 0) !== (after[t] ?? 0))
    .map((t) => `    ${t}: ${before[t] ?? 0} -> ${after[t] ?? 0}`);
  return [
    ...(lines.length ? lines : ['    (no table changed)']),
    `    total: ${totalOf(before)} -> ${totalOf(after)} rows`,
  ].join('\n');
}

/** The sentence every destructive script prints before it acts: what, where and how much. */
function describeTarget({ action, database, host, counts }) {
  return [
    `${action}`,
    `  database: ${database}`,
    `  host:     ${host}`,
    `  rows now: ${totalOf(counts)} in ${Object.keys(counts).length} tables`,
    formatCounts(counts),
  ].join('\n');
}

/**
 * The decision. Never throws, never changes anything except (with dumpFirst) writing a dump.
 *   execute   false = dry run: { ok: false, dryRun: true }
 * Returns { ok, dryRun?, problems, protected, dump? }.
 */
function checkGuard({
  env = process.env,
  database,
  execute,
  dumpFirst = false,
  backupDir,
  dumpUrl,
  now,
  listDump,
  makeDump = makeVerifiedDump,
}) {
  if (!execute)
    return { ok: false, dryRun: true, problems: [], protected: isProtected(env, database) };
  const protectedSetting = isProtected(env, database);
  const problems = [];
  let dump;
  if (protectedSetting) {
    if (env.I_UNDERSTAND_THIS_DESTROYS !== database)
      problems.push(
        `Refused: this is a protected setting. Set I_UNDERSTAND_THIS_DESTROYS=${database} to confirm that the database "${database}" is the one to change.`,
      );
    const dir = backupDir || env.BACKUP_DIR;
    if (!dir)
      problems.push(
        'Refused: set BACKUP_DIR (or give --backup-dir) to the folder that holds the database dumps.',
      );
    else {
      const fresh = findFreshDump(dir, { database, now, listDump, env });
      if (fresh.ok) dump = fresh;
      else if (dumpFirst) {
        if (!dumpUrl)
          problems.push(
            'Refused: --dump-first needs the owner connection (DCC_MIGRATE_DATABASE_URL).',
          );
        else {
          const made = makeDump({ env, url: dumpUrl, dir, database });
          if (made.ok) dump = made;
          else
            problems.push(`Refused: --dump-first did not produce a verified dump: ${made.reason}`);
        }
      } else
        problems.push(
          `Refused: no verified dump of "${database}" younger than ${MAX_DUMP_AGE_HOURS} hours in ${dir} (${fresh.reason}). Take one with: node scripts/db/backup.mjs "${dir}", or add --dump-first.`,
        );
    }
  }
  return { ok: problems.length === 0, problems, protected: protectedSetting, dump };
}

module.exports = {
  MAX_DUMP_AGE_HOURS,
  environmentOf,
  isProtected,
  databaseOf,
  hostOf,
  withDatabase,
  findFreshDump,
  makeVerifiedDump,
  listDumpWithPgRestore,
  childEnv,
  rowCounts,
  totalOf,
  formatCounts,
  formatDiff,
  describeTarget,
  checkGuard,
};
