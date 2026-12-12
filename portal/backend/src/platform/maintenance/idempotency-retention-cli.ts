import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { parseDays, pruneIdempotencyKeys, RetentionInputError } from './idempotency-retention';

/**
 * The retention command for idempotency keys (H-15). Run from the repository root:
 *   npm run idempotency:prune -- --older-than-days 90            dry run: counts only, changes nothing
 *   npm run idempotency:prune -- --older-than-days 90 --execute  removes the eligible keys, records it in the audit trail (--apply still works)
 * Platform guard (scripts/db/guard-lib.cjs, docs/devops/DESTRUCTIVE-SCRIPTS.md): in production, on the mirror or on a database
 * called *prod*, --execute also needs I_UNDERSTAND_THIS_DESTROYS=<the database name> and a verified dump younger than 24 hours
 * in BACKUP_DIR (or --backup-dir), or --dump-first to make and verify one (it needs DCC_MIGRATE_DATABASE_URL for that).
 * On a server (built code): node portal/backend/dist/platform/maintenance/idempotency-retention-cli.js ...
 * Read docs/devops/IDEMPOTENCY-RETENTION.md first. Uses the normal runtime role (DCC_DATABASE_URL).
 */
const root = resolve(__dirname, '..', '..', '..', '..', '..');
if (!process.env.DCC_ENV_FILE && existsSync(resolve(root, '.env')))
  process.loadEnvFile(resolve(root, '.env'));

/** The shared guard (plain CommonJS in scripts/db, the same library the database scripts use). */
interface Guard {
  databaseOf(url: string): string;
  hostOf(url: string): string;
  checkGuard(options: {
    env: NodeJS.ProcessEnv;
    database: string;
    execute: boolean;
    dumpFirst: boolean;
    backupDir?: string;
    dumpUrl?: string;
  }): { ok: boolean; problems: string[]; dump?: { file: string } };
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const guard = require(resolve(root, 'scripts', 'db', 'guard-lib.cjs')) as Guard;

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const unknownFlags = args.filter(
    (a, i) =>
      a.startsWith('--') &&
      a !== '--apply' &&
      a !== '--execute' &&
      a !== '--dump-first' &&
      a !== '--backup-dir' &&
      a !== '--older-than-days' &&
      args[i - 1] !== '--older-than-days' &&
      args[i - 1] !== '--backup-dir',
  );
  if (unknownFlags.length) {
    console.error(`Unknown option: ${unknownFlags.join(' ')}`);
    return 2;
  }
  let days: number;
  try {
    days = parseDays(option(args, '--older-than-days'));
  } catch (error) {
    if (error instanceof RetentionInputError) {
      console.error(error.message);
      console.error(
        'Usage: idempotency:prune --older-than-days <N> [--execute] [--dump-first] [--backup-dir <folder>]',
      );
      return 2;
    }
    throw error;
  }
  const apply = args.includes('--execute') || args.includes('--apply');
  const url = process.env.DCC_DATABASE_URL;
  if (!url) {
    console.error('Missing DCC_DATABASE_URL. Copy .env.example to .env.');
    return 2;
  }
  const database = guard.databaseOf(url);
  const backupDirIndex = args.indexOf('--backup-dir');
  const decision = guard.checkGuard({
    env: process.env,
    database,
    execute: apply,
    dumpFirst: args.includes('--dump-first'),
    backupDir: backupDirIndex >= 0 ? args[backupDirIndex + 1] : undefined,
    dumpUrl: process.env.DCC_MIGRATE_DATABASE_URL,
  });
  if (apply && !decision.ok) {
    for (const problem of decision.problems) console.error(problem);
    return 1;
  }

  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const countKeys = async () =>
      Number((await db.query('select count(*)::text as n from idempotency_keys')).rows[0]!.n);
    const keysBefore = await countKeys();
    console.log(
      `database: ${database} on ${guard.hostOf(url)} (idempotency_keys: ${keysBefore} rows)${decision.dump ? `; verified dump: ${decision.dump.file}` : ''}`,
    );
    const report = await pruneIdempotencyKeys(db, { days, apply });
    console.log(
      `${apply ? 'APPLIED' : 'DRY RUN (nothing changed; add --execute to remove)'}: cutoff ${report.cutoff} (${days} days)`,
    );
    console.log(`  done keys: ${report.doneTotal}`);
    console.log(
      `    eligible (older than the cutoff, no scheduled or pending publication): ${report.eligible}`,
    );
    console.log(`    kept, newer than the cutoff: ${report.keptRecent}`);
    console.log(`    kept, a publication still waits on them: ${report.keptUnsettledPublication}`);
    console.log(`  never touched: in_progress ${report.inProgress}, unknown ${report.unknown}`);
    if (apply) {
      console.log(
        `  removed: ${report.removed}${report.oldestRemoved ? ` (last updated ${report.oldestRemoved} to ${report.newestRemoved})` : ''}`,
      );
      console.log(`  audit event: ${report.auditEventId}`);
      console.log(`  idempotency_keys rows before -> after: ${keysBefore} -> ${await countKeys()}`);
    }
    return 0;
  } finally {
    await db.end();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
