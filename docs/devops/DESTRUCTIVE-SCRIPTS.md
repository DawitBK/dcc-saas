# Destructive scripts and the platform guard

Owner: Dawit. Written 2026-12-09 (platform parity: the same rules as SSO, DMS and GMS). Code: `scripts/db/guard-lib.cjs`.
Tests: `scripts/db/guard.test.mjs` (`npm run test:guards`, part of `npm test`; they use a scratch database made for the run and never touch `dcc_dev`, `dcc_test`, the mirror or the engine).

## The rules

1. **A script that deletes or overwrites is a dry run until `--execute`.** The dry run prints the database, the host and the row counts it would touch, and changes nothing.
2. **A protected setting needs two more things.** Protected means: `DCC_ENVIRONMENT` is `production` or `mirror`, `NODE_ENV=production`, or the database name contains `prod`. (The live server runs DCC as `mirror` until two-factor sign-in is switched on, and its database is `dccprod`: it is protected on purpose.)
   - `I_UNDERSTAND_THIS_DESTROYS` must **equal the actual database name**. Not `yes`, not another database.
   - A **verified dump younger than 24 hours** of that database must be in `BACKUP_DIR` (or `--backup-dir <folder>`), **or** `--dump-first` makes one now and verifies it. Verified = the manifest exists, its size and SHA-256 match the file, `pg_restore --list` reads it, and it names this database (the database is read from the dump itself, so dumps made before 2026-12-09 verify the same way).
3. **Counts before and after** are printed. The confirmation text names the database and the host.
4. A name that reads like setup must not destroy: that is why `bootstrap.mjs --reset` now **refuses** (exit 2) and points at `reset-databases.mjs`.

The guard never changes anything itself (except `--dump-first`, which only writes a dump). Where it refuses it says which rule and what to type.

## Every script that changes data, and what it does now

| Script                                                                                               | What it does                                              | Guard                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/db/reset-databases.mjs` (new; `npm run db:reset`)                                           | Drops and recreates the dev and test databases            | Dry run by default (`npm run db:reset:dry`); `npm run db:reset` passes `--execute` itself, because the development reset is its whole purpose. Protected: `--database <name>` is required, full guard (rules 2 and 3).                                                                               |
| `scripts/db/bootstrap.mjs`                                                                           | Creates roles and databases (idempotent, deletes nothing) | `--reset` refuses. Refuses production as before.                                                                                                                                                                                                                                                     |
| `scripts/db/restore.mjs`                                                                             | Restores a dump into a database                           | Dry run by default. Refuses the configured live database and any target that already has tables unless `DCC_RESTORE_OVER_LIVE=yes`, then the full guard (the dump required is of the target being overwritten). In a protected setting even a new target must be named. Row counts before and after. |
| `portal/backend/src/platform/maintenance/idempotency-retention-cli.ts` (`npm run idempotency:prune`) | Removes old `done` idempotency keys                       | Dry run by default; `--execute` (`--apply` kept as an alias); full guard in a protected setting; `idempotency_keys` count before and after (the runtime role cannot count other tables: row-level security).                                                                                         |
| `portal/backend/src/platform/database/seed.ts` (`npm run db:seed`)                                   | Inserts three fictional demo companies                    | Refuses production (now also by `DCC_ENVIRONMENT`). On the mirror or a `*prod*` database it needs `I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA=<database>`. Row counts before and after.                                                                                                                     |
| `scripts/demo/seed-sample-data.mjs`                                                                  | Fills a demo database through the API                     | Already refused production and needed `I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA=<database>`; now also prints the rows before and after.                                                                                                                                                                   |
| `scripts/deploy/backup-all.mjs`                                                                      | Backup; prunes dumps beyond the newest 42                 | Deletes only **old backups**, only after the new one succeeded, never down to nothing (`dumpsToPrune`, tested). Not a data-destroying script.                                                                                                                                                        |
| `scripts/demo/load-working-defaults.mjs`                                                             | Enters the approval matrix through the API                | Never deletes; `--update` overwrites a rule on purpose and is explicit; has `--dry-run`. Uses signed-in sessions, no database connection.                                                                                                                                                            |
| `scripts/verify/*.mjs` (`sso-browser-checks.mjs` deletes test memberships and policies)              | Development verification                                  | Each refuses anything but a development setup on loopback addresses.                                                                                                                                                                                                                                 |
| Migrations (`npm run db:migrate`)                                                                    | Forward-only schema changes                               | Never edited once merged; the deploy script takes a backup first ([DEPLOYMENT-AND-ROLLBACK](DEPLOYMENT-AND-ROLLBACK.md)).                                                                                                                                                                            |

`DCC_PG_BIN` (optional) is the folder that holds `pg_dump`, `pg_restore` and `psql`; it is put in front of the PATH for the dump, the restore and the verification. `pg_dump` must not be older than the server it dumps.

## Examples

```bash
npm run db:reset:dry                                   # what would be dropped: names, host, rows
node scripts/db/reset-databases.mjs --database dcc_dev --execute

# the mirror or production: one database, named, with a fresh dump
I_UNDERSTAND_THIS_DESTROYS=dccprod BACKUP_DIR=B:\EXAMPLECORP-BACKUP\dcc\db \
  node scripts/db/reset-databases.mjs --database dccprod --execute --dump-first
```

On the live server these should **not** be needed: nobody resets `dccprod`. They exist so that, if someone runs one by mistake, it stops and says why.

## Which database the server's daily backup covers

See "Backup coverage on the live server" in [BACKUP-AND-RECOVERY](BACKUP-AND-RECOVERY.md).
