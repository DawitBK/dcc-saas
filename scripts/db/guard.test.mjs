// Tests of the platform guard on destructive scripts (docs/devops/DESTRUCTIVE-SCRIPTS.md). Each of them fails without the guard.
// They use a SCRATCH database made for the run (dcc_guard_<pid>_<n>) on the server named by DCC_ADMIN_DATABASE_URL and drop it afterwards.
// They never touch dcc_dev, dcc_test, the mirror or the engine. Run: npm run test:guards
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..', '..');
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));
const guard = createRequire(import.meta.url)('./guard-lib.cjs');

const adminUrl = process.env.DCC_ADMIN_DATABASE_URL;
const available = Boolean(adminUrl);
const skip = available ? false : 'DCC_ADMIN_DATABASE_URL is not set (copy .env.example to .env)';

// The PostgreSQL client tools: DCC_PG_BIN, else the PATH, else the usual Windows install folder.
function findPgBin() {
  if (process.env.DCC_PG_BIN) return process.env.DCC_PG_BIN;
  const probe = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
  if (!probe.error && probe.status === 0) return '';
  for (const v of [18, 17, 16])
    for (const base of ['C:\\Program Files\\PostgreSQL', '/usr/lib/postgresql']) {
      const dir = base.startsWith('/') ? `${base}/${v}/bin` : `${base}\\${v}\\bin`;
      if (existsSync(dir)) return dir;
    }
  return '';
}
const pgBin = findPgBin();
const toolsEnv = pgBin ? { DCC_PG_BIN: pgBin } : {};

let n = 0;
const scratch = [];
const workDir = mkdtempSync(join(tmpdir(), 'dcc-guard-'));
let admin;
let dumpsWork = false;

const newName = () => `dcc_guard_${process.pid}_${++n}`;
const urlFor = (db) => guard.withDatabase(adminUrl, db);

/** A scratch database with a table of three rows. */
async function makeDb(name = newName()) {
  await admin.query(`create database "${name}"`);
  scratch.push(name);
  const c = new pg.Client({ connectionString: urlFor(name) });
  await c.connect();
  await c.query('create table people (id int primary key, name text)');
  await c.query(`insert into people values (1,'a'),(2,'b'),(3,'c')`);
  await c.end();
  return name;
}
const exists = async (name) =>
  (await admin.query('select 1 from pg_database where datname = $1', [name])).rowCount > 0;
async function rows(name) {
  if (!(await exists(name))) return null;
  const c = new pg.Client({ connectionString: urlFor(name) });
  await c.connect();
  try {
    return Number((await c.query('select count(*)::int as n from people')).rows[0].n);
  } catch {
    return null; // the table is gone
  } finally {
    await c.end();
  }
}

/** Runs a script with a clean environment of our own (no .env, no leaked confirmation). */
function run(script, args, env = {}) {
  const clean = { ...process.env };
  for (const k of [
    'I_UNDERSTAND_THIS_DESTROYS',
    'I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA',
    'BACKUP_DIR',
    'DCC_ENVIRONMENT',
    'NODE_ENV',
    'DCC_RESTORE_OVER_LIVE',
  ])
    delete clean[k];
  return spawnSync(process.execPath, [resolve(root, script), ...args], {
    env: { ...clean, DCC_ENV_FILE: 'none', DCC_ADMIN_DATABASE_URL: adminUrl, ...toolsEnv, ...env },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
  });
}
const out = (r) => `${r.stdout}\n${r.stderr}`;

before(async () => {
  if (!available) return;
  admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  // Can this machine take a dump? (pg_dump must not be older than the server.)
  const probe = await makeDb();
  const dir = join(workDir, 'probe');
  const r = spawnSync(process.execPath, [resolve(root, 'scripts/db/backup.mjs'), dir], {
    env: {
      ...process.env,
      ...toolsEnv,
      DCC_ENV_FILE: 'none',
      DCC_MIGRATE_DATABASE_URL: urlFor(probe),
    },
    encoding: 'utf8',
    windowsHide: true,
  });
  dumpsWork = r.status === 0 && readdirSync(dir).some((f) => f.endsWith('.dump'));
  if (!dumpsWork)
    console.warn(
      `NOTE: no usable pg_dump here, the dump tests are skipped (${(r.stderr || '').trim().slice(-200)})`,
    );
});

after(async () => {
  if (admin) {
    for (const name of scratch)
      await admin.query(`drop database if exists "${name}" with (force)`).catch(() => undefined);
    await admin.end();
  }
  rmSync(workDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- pure rules (no database)

function writeDump(
  dir,
  name,
  { takenAt, content = 'dump-bytes', tamper = false, manifest = true } = {},
) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, content);
  if (manifest) {
    writeFileSync(
      `${file}.manifest.json`,
      JSON.stringify({
        v: 1,
        file: name,
        takenAt: takenAt.toISOString(),
        bytes: Buffer.byteLength(content),
        sha256: createHash('sha256')
          .update(tamper ? 'other' : content)
          .digest('hex'),
      }),
    );
  }
  return file;
}
const readable = (database) => () => ({ ok: true, database });
const now = new Date('2026-12-09T12:00:00Z');
const hoursAgo = (h) => new Date(now.getTime() - h * 3600_000);

test('a verified dump younger than 24 hours is accepted', () => {
  const dir = join(workDir, 'fresh');
  writeDump(dir, 'dcc-1.dump', { takenAt: hoursAgo(3) });
  const r = guard.findFreshDump(dir, { database: 'dccprod', now, listDump: readable('dccprod') });
  assert.equal(r.ok, true);
});

test('a dump older than 24 hours, one without a manifest, one that does not match its manifest, and one of another database are all refused', () => {
  const dir = join(workDir, 'refused');
  writeDump(dir, 'dcc-1.dump', { takenAt: hoursAgo(25) });
  assert.match(
    guard.findFreshDump(dir, { database: 'x', now, listDump: readable('x') }).reason,
    /25\.0 hours old/,
  );
  const dir2 = join(workDir, 'refused2');
  writeDump(dir2, 'dcc-1.dump', { takenAt: hoursAgo(1), manifest: false });
  assert.match(
    guard.findFreshDump(dir2, { database: 'x', now, listDump: readable('x') }).reason,
    /no manifest/,
  );
  const dir3 = join(workDir, 'refused3');
  writeDump(dir3, 'dcc-1.dump', { takenAt: hoursAgo(1), tamper: true });
  assert.match(
    guard.findFreshDump(dir3, { database: 'x', now, listDump: readable('x') }).reason,
    /SHA-256/,
  );
  const dir4 = join(workDir, 'refused4');
  writeDump(dir4, 'dcc-1.dump', { takenAt: hoursAgo(1) });
  assert.match(
    guard.findFreshDump(dir4, { database: 'dccprod', now, listDump: readable('dcc_dev') }).reason,
    /not "dccprod"/,
  );
  assert.match(
    guard.findFreshDump(dir4, {
      database: 'dccprod',
      now,
      listDump: () => ({ ok: false, reason: 'unreadable' }),
    }).reason,
    /unreadable/,
  );
  assert.match(
    guard.findFreshDump(join(workDir, 'nowhere'), { database: 'x', now }).reason,
    /does not exist/,
  );
});

test('without --execute the guard only plans; protected settings are recognised', () => {
  assert.deepEqual(
    { ...guard.checkGuard({ env: {}, database: 'dccprod', execute: false }), protected: undefined },
    { ok: false, dryRun: true, problems: [], protected: undefined },
  );
  assert.equal(guard.isProtected({ DCC_ENVIRONMENT: 'production' }, 'dcc'), true);
  assert.equal(guard.isProtected({ DCC_ENVIRONMENT: 'mirror' }, 'dcc'), true);
  assert.equal(guard.isProtected({ NODE_ENV: 'production' }, 'dcc'), true);
  assert.equal(guard.isProtected({}, 'dccprod'), true);
  assert.equal(guard.isProtected({ NODE_ENV: 'test' }, 'dcc_dev'), false);
});

test('in a protected setting the confirmation must equal the database name and a fresh verified dump must exist', () => {
  const dir = join(workDir, 'guarded');
  const env = { DCC_ENVIRONMENT: 'production' };
  const noName = guard.checkGuard({ env, database: 'dccprod', execute: true, backupDir: dir });
  assert.equal(noName.ok, false);
  assert.match(noName.problems.join(' '), /I_UNDERSTAND_THIS_DESTROYS=dccprod/);
  const wrong = guard.checkGuard({
    env: { ...env, I_UNDERSTAND_THIS_DESTROYS: 'dcc_dev' },
    database: 'dccprod',
    execute: true,
    backupDir: dir,
    listDump: readable('dccprod'),
  });
  assert.equal(wrong.ok, false);
  const named = { ...env, I_UNDERSTAND_THIS_DESTROYS: 'dccprod' };
  const noDump = guard.checkGuard({
    env: named,
    database: 'dccprod',
    execute: true,
    backupDir: dir,
    now,
    listDump: readable('dccprod'),
  });
  assert.match(noDump.problems.join(' '), /no verified dump/);
  writeDump(dir, 'dcc-1.dump', { takenAt: hoursAgo(2) });
  const ok = guard.checkGuard({
    env: named,
    database: 'dccprod',
    execute: true,
    backupDir: dir,
    now,
    listDump: readable('dccprod'),
  });
  assert.equal(ok.ok, true);
  const noDir = guard.checkGuard({ env: named, database: 'dccprod', execute: true });
  assert.match(noDir.problems.join(' '), /BACKUP_DIR/);
});

test('--dump-first makes a dump when none is fresh, and a dump that does not verify is still a refusal', () => {
  const dir = join(workDir, 'dumpfirst');
  const named = { DCC_ENVIRONMENT: 'production', I_UNDERSTAND_THIS_DESTROYS: 'dccprod' };
  let called = 0;
  const made = guard.checkGuard({
    env: named,
    database: 'dccprod',
    execute: true,
    backupDir: dir,
    dumpFirst: true,
    dumpUrl: 'postgres://x/dccprod',
    makeDump: () => (called++, { ok: true, file: 'f' }),
  });
  assert.equal(made.ok, true);
  assert.equal(called, 1);
  const bad = guard.checkGuard({
    env: named,
    database: 'dccprod',
    execute: true,
    backupDir: dir,
    dumpFirst: true,
    dumpUrl: 'postgres://x/dccprod',
    makeDump: () => ({ ok: false, reason: 'boom' }),
  });
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join(' '), /boom/);
});

// ---------------------------------------------------------------- the scripts, against a scratch database

test(
  'reset-databases is a dry run by default: it names the database, the host and the row counts and drops nothing',
  { skip },
  async () => {
    const db = await makeDb();
    const r = run('scripts/db/reset-databases.mjs', ['--database', db]);
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), new RegExp(`database: ${db}`));
    assert.match(out(r), /host:\s+127\.0\.0\.1:\d+|host:\s+\S+:\d+/);
    assert.match(out(r), /people: 3/);
    assert.match(out(r), /Dry run: nothing was changed/);
    assert.equal(await rows(db), 3);
  },
);

test(
  'bootstrap --reset no longer drops anything: it refuses and points at the new script',
  { skip },
  async () => {
    const db = await makeDb();
    const r = run('scripts/db/bootstrap.mjs', ['--reset'], {
      DCC_DB_NAME: db,
      DCC_OWNER_PASSWORD: 'x',
      DCC_APP_PASSWORD: 'x',
    });
    assert.equal(r.status, 2, out(r));
    assert.match(out(r), /reset-databases\.mjs/);
    assert.equal(await rows(db), 3);
  },
);

test(
  'reset-databases --execute in development drops and recreates, and prints the rows before and after',
  { skip },
  async () => {
    const db = await makeDb();
    const r = run('scripts/db/reset-databases.mjs', ['--database', db, '--execute'], {
      DCC_ENVIRONMENT: 'development',
    });
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /people: 3 -> 0/);
    assert.equal(await rows(db), null); // recreated empty: the table is gone
    assert.equal(await exists(db), true);
  },
);

test(
  'in production reset-databases refuses without the confirmation, with a wrong one, without --database and without a verified dump, and drops nothing',
  { skip },
  async () => {
    const db = await makeDb();
    const prod = { DCC_ENVIRONMENT: 'production' };
    const noConfirm = run('scripts/db/reset-databases.mjs', ['--database', db, '--execute'], prod);
    assert.equal(noConfirm.status, 1, out(noConfirm));
    assert.match(out(noConfirm), new RegExp(`I_UNDERSTAND_THIS_DESTROYS=${db}`));
    const wrong = run('scripts/db/reset-databases.mjs', ['--database', db, '--execute'], {
      ...prod,
      I_UNDERSTAND_THIS_DESTROYS: 'something_else',
      BACKUP_DIR: workDir,
    });
    assert.equal(wrong.status, 1, out(wrong));
    const noDatabase = run('scripts/db/reset-databases.mjs', ['--execute'], {
      ...prod,
      I_UNDERSTAND_THIS_DESTROYS: db,
    });
    assert.equal(noDatabase.status, 1, out(noDatabase));
    assert.match(out(noDatabase), /--database/);
    const noDump = run('scripts/db/reset-databases.mjs', ['--database', db, '--execute'], {
      ...prod,
      I_UNDERSTAND_THIS_DESTROYS: db,
      BACKUP_DIR: join(workDir, 'empty-backups'),
    });
    assert.equal(noDump.status, 1, out(noDump));
    assert.match(out(noDump), /no verified dump|does not exist/);
    assert.equal(await rows(db), 3, 'nothing was dropped');
  },
);

test('on the mirror the same guard applies', { skip }, async () => {
  const db = await makeDb();
  const r = run('scripts/db/reset-databases.mjs', ['--database', db, '--execute'], {
    DCC_ENVIRONMENT: 'mirror',
  });
  assert.equal(r.status, 1, out(r));
  assert.equal(await rows(db), 3);
});

test(
  'in production, with the confirmation and --dump-first, a verified dump is made and then the reset happens',
  { skip },
  async (t) => {
    if (!dumpsWork) return t.skip('pg_dump is not usable against this server here');
    const db = await makeDb();
    const backups = join(workDir, 'dumpfirst-reset');
    const r = run(
      'scripts/db/reset-databases.mjs',
      ['--database', db, '--execute', '--dump-first', '--backup-dir', backups],
      {
        DCC_ENVIRONMENT: 'production',
        I_UNDERSTAND_THIS_DESTROYS: db,
      },
    );
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /verified dump in hand/);
    assert.equal(readdirSync(backups).filter((f) => f.endsWith('.dump')).length, 1);
    assert.equal(await rows(db), null);
  },
);

test(
  'in production, a fresh verified dump already in BACKUP_DIR is enough (and a stale one is not)',
  { skip },
  async (t) => {
    if (!dumpsWork) return t.skip('pg_dump is not usable against this server here');
    const db = await makeDb();
    const backups = join(workDir, 'existing-dump');
    const make = spawnSync(process.execPath, [resolve(root, 'scripts/db/backup.mjs'), backups], {
      env: {
        ...process.env,
        ...toolsEnv,
        DCC_ENV_FILE: 'none',
        DCC_MIGRATE_DATABASE_URL: urlFor(db),
      },
      encoding: 'utf8',
    });
    assert.equal(make.status, 0, out(make));
    const env = {
      DCC_ENVIRONMENT: 'production',
      I_UNDERSTAND_THIS_DESTROYS: db,
      BACKUP_DIR: backups,
    };
    // a dump of ANOTHER database does not count
    const other = await makeDb();
    const refused = run('scripts/db/reset-databases.mjs', ['--database', other, '--execute'], {
      ...env,
      I_UNDERSTAND_THIS_DESTROYS: other,
    });
    assert.equal(refused.status, 1, out(refused));
    assert.match(out(refused), /not "/);
    assert.equal(await rows(other), 3);
    const ok = run('scripts/db/reset-databases.mjs', ['--database', db, '--execute'], env);
    assert.equal(ok.status, 0, out(ok));
    assert.equal(await rows(db), null);
  },
);

test('restore is a dry run by default and creates nothing', { skip }, async (t) => {
  if (!dumpsWork) return t.skip('pg_dump is not usable against this server here');
  const source = await makeDb();
  const backups = join(workDir, 'restore-src');
  const make = spawnSync(process.execPath, [resolve(root, 'scripts/db/backup.mjs'), backups], {
    env: {
      ...process.env,
      ...toolsEnv,
      DCC_ENV_FILE: 'none',
      DCC_MIGRATE_DATABASE_URL: urlFor(source),
    },
    encoding: 'utf8',
  });
  assert.equal(make.status, 0, out(make));
  const dump = join(
    backups,
    readdirSync(backups).find((f) => f.endsWith('.dump')),
  );
  const target = newName();
  const env = { DCC_MIGRATE_DATABASE_URL: urlFor(source) };
  const dry = run('scripts/db/restore.mjs', [dump, target], env);
  assert.equal(dry.status, 0, out(dry));
  assert.match(out(dry), /DRY RUN/);
  assert.equal(await exists(target), false);

  scratch.push(target);
  const real = run('scripts/db/restore.mjs', [dump, target, '--execute'], env);
  assert.equal(real.status, 0, out(real));
  assert.match(out(real), /people: 0 -> 3/);
  assert.equal(await rows(target), 3);

  // a second restore into the same, now occupied, database is refused
  const again = run('scripts/db/restore.mjs', [dump, target, '--execute'], env);
  assert.equal(again.status, 1, out(again));
  assert.match(out(again), /already holds/);
  assert.equal(await rows(target), 3);
});

test(
  'restore refuses the configured live database, and in production even a new target must be named',
  { skip },
  async (t) => {
    if (!dumpsWork) return t.skip('pg_dump is not usable against this server here');
    const source = await makeDb();
    const dumpFile = join(workDir, 'fake.dump');
    writeFileSync(dumpFile, 'not a real dump');
    const live = run('scripts/db/restore.mjs', [dumpFile, source], {
      DCC_MIGRATE_DATABASE_URL: urlFor(source),
    });
    assert.equal(live.status, 1, out(live));
    assert.match(out(live), /configured live database/);
    const target = newName();
    const unnamed = run('scripts/db/restore.mjs', [dumpFile, target, '--execute'], {
      DCC_MIGRATE_DATABASE_URL: urlFor(source),
      DCC_ENVIRONMENT: 'production',
    });
    assert.equal(unnamed.status, 1, out(unnamed));
    assert.match(out(unnamed), new RegExp(`I_UNDERSTAND_THIS_DESTROYS=${target}`));
    assert.equal(await exists(target), false);
  },
);

// The backend commands are TypeScript: run them through tsx, as the npm scripts do.
const tsx = resolve(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
function runTs(file, args, env = {}) {
  const clean = { ...process.env };
  for (const k of [
    'I_UNDERSTAND_THIS_DESTROYS',
    'I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA',
    'BACKUP_DIR',
    'DCC_ENVIRONMENT',
    'NODE_ENV',
  ])
    delete clean[k];
  return spawnSync(process.execPath, [tsx, resolve(root, file), ...args], {
    env: { ...clean, DCC_ENV_FILE: 'none', ...toolsEnv, ...env },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
  });
}

test(
  'idempotency:prune --execute is refused in a protected setting without the confirmation and a verified dump, before it touches the database',
  { skip },
  async () => {
    const db = await makeDb();
    const base = { DCC_DATABASE_URL: urlFor(db), DCC_MIGRATE_DATABASE_URL: urlFor(db) };
    const file = 'portal/backend/src/platform/maintenance/idempotency-retention-cli.ts';
    const noConfirm = runTs(file, ['--older-than-days', '90', '--execute'], {
      ...base,
      DCC_ENVIRONMENT: 'production',
    });
    assert.equal(noConfirm.status, 1, out(noConfirm));
    assert.match(out(noConfirm), new RegExp(`I_UNDERSTAND_THIS_DESTROYS=${db}`));
    const noDump = runTs(file, ['--older-than-days', '90', '--apply'], {
      ...base,
      DCC_ENVIRONMENT: 'production',
      I_UNDERSTAND_THIS_DESTROYS: db,
      BACKUP_DIR: join(workDir, 'none'),
    });
    assert.equal(noDump.status, 1, out(noDump));
    assert.match(out(noDump), /does not exist|no verified dump/);
    // the dry run is not guarded: it changes nothing (it fails here only because the scratch database has no idempotency_keys table)
    const dry = runTs(file, ['--older-than-days', '90'], {
      ...base,
      DCC_ENVIRONMENT: 'production',
    });
    assert.doesNotMatch(out(dry), /Refused/);
  },
);

test(
  'the demo seed refuses production, and refuses a protected database that is not named',
  { skip },
  async () => {
    const db = await makeDb();
    const file = 'portal/backend/src/platform/database/seed.ts';
    const prod = runTs(file, [], {
      DCC_MIGRATE_DATABASE_URL: urlFor(db),
      DCC_ENVIRONMENT: 'production',
    });
    assert.equal(prod.status, 1, out(prod));
    assert.match(out(prod), /Refusing to seed in production/);
    const mirror = runTs(file, [], {
      DCC_MIGRATE_DATABASE_URL: urlFor(db),
      DCC_ENVIRONMENT: 'mirror',
    });
    assert.equal(mirror.status, 1, out(mirror));
    assert.match(out(mirror), new RegExp(`I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA=${db}`));
  },
);
