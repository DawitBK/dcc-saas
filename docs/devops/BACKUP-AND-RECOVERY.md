# Backup and recovery

Owner: Dawit. Scripts: `scripts/db/backup.mjs`, `scripts/db/restore.mjs`. **Rehearsed on development data on 2026-11-10**:
dump, restore into a scratch database, identical row counts and `audit_verify()` returned ok. **Never run on a server yet.**

## What to back up

- The DCC PostgreSQL database (people, memberships, accounts, audit trail, later content and approvals). A backup holds personal data and
  the audit trail: store and transport it like production data.
- The server's environment file and the key file `DCC_KEY_FILE` (secrets) through the Group's normal secret handling, **not** with the database dump.
- The media folder `DCC_MEDIA_DIR` (uploaded pictures and videos): the scheduled backup copies it.
- Postiz has its own databases and uploads: its backup is a separate procedure on its host (Wren writes it).

## Targets (from the proposal, initial)

Recovery point objective 4 hours; recovery time objective 8 hours. A daily dump does **not** meet a 4-hour RPO: either dump every 4 hours
or use PostgreSQL WAL archiving. Decision D-10.

## Backup

```bash
node scripts/db/backup.mjs <output folder>     # custom-format dump as dcc_owner, file named by timestamp
```

It writes two files: the dump, and `<dump>.manifest.json` with the dump's size and SHA-256 and the **audit chain head** at the
moment of the backup (which event was the last one, its hash, how many events). Keep the two together. The manifest is how a
restored database is proven to be the one that was backed up (decision D-06).

Schedule (decision D-10): every 4 hours by the server's task scheduler, a copy off the server once a day, several generations
kept, a restore rehearsal each quarter. The task is registered by `scripts/windows/register-dcc-tasks.ps1` (DCC-Backup, every 4 hours; a missed run is made up when the machine is next on), **on the server once the server exists** (D-04).

**What one scheduled run does** (`node scripts/deploy/backup-all.mjs --env <file> --dir <folder>`, proven on 2026-11-29 against the mirror database): the dump and its manifest (as above); the **media folder** (`DCC_MEDIA_DIR`: the pictures and videos people uploaded, copied beside the dump, adding only files not already there); only the newest 42 dumps kept (a week); and `last-success.txt` written only when everything worked, so a monitor can tell "the backup ran" from "the task exists". It does **not** copy the environment file or the key file: **back up `DCC_KEY_FILE` by hand, once, to a place that is not this server, and again whenever it changes. Without the key ring the encrypted values in a restored database cannot be read.**

## Restore (always rehearse into a scratch database first)

```bash
node scripts/db/restore.mjs <dump file> dcc_restore_check            # dry run
node scripts/db/restore.mjs <dump file> dcc_restore_check --execute
psql ... -d dcc_restore_check -c "select * from audit_verify()"      # expect ok = t
psql ... -d dcc_restore_check -c "select * from audit_head()"        # compare with "audit" in the manifest
```

The restored database must show **at least** the manifest's number of events, and **exactly** the manifest's hash at the
manifest's event number (`select audit_hash_at(<lastId>)`). Events appended while the dump was running may also be there: that is
expected. Then compare row counts with the source.

Rehearsed again on 2026-11-14 on development data: restored into `dcc_restore_check`, audit head equal to the manifest (event 17,
same hash), chain verified, row counts of users, memberships, companies and social accounts equal to the source. The script refuses to restore over the configured live database unless you set
`DCC_RESTORE_OVER_LIVE=yes` deliberately; it also refuses a target that already holds tables, and on production, the mirror or a `*prod*` database it needs `I_UNDERSTAND_THIS_DESTROYS=<target>` (platform guard: [DESTRUCTIVE-SCRIPTS](DESTRUCTIVE-SCRIPTS.md)). It prints the target's row counts before and after. A real recovery: stop the API, take a safety backup of what is there, restore into a new database,
verify, switch the connection, start, check `/api/health/ready` and sign in.

## After a restore

- Sessions in the dump are valid sessions: end them if the dump is old or the cause was a compromise (`delete from sessions`).
- If the audit chain does not verify, stop and escalate: that is a security incident, not a backup problem.

## Rehearsal of 2026-11-29: the new scheduled backup, restored

`scripts/deploy/backup-all.mjs` was run against the mirror database (`dccprod`, native PostgreSQL 17), and the dump was restored with `scripts/db/restore.mjs` into a scratch database on the development server (a different server and version of the host, same PostgreSQL major). Result: **0 restore errors** (restoring twice into the same scratch database makes "already exists" errors: always restore into a new database), `audit_verify()` true, the audit head equal to the manifest (event 239, the same hash), and the row counts of users (25), social accounts (12), content items (35) and publications (14) equal to the source. The media folder copy was made beside the dump. The scratch database was dropped afterwards. **Still not rehearsed:** a restore on the live server, and a restore of the media folder into a running system.

## Backup coverage on the live server (checked 2026-12-09)

DCC's database (`dccprod`) is backed up by DCC's **own** scheduled task, `DCC-Backup` (every 4 hours, `scripts/deploy/backup-all.mjs`, registered by `scripts/windows/register-dcc-tasks.ps1`), into `B:\EXAMPLECORP-BACKUP\dcc\db`, with the media folder beside it and `last-success.txt`. It is **not** part of the company platform's daily set: `deploy\backup-all.ps1` in the root repository names only GMS, SSO and DMS, so DCC has no dated `daily\<date>\` set, no `MANIFEST.json` entry and no seven-set rotation, and `deploy\restore-from-backup.ps1` does not know it. Two things are in **no** backup: the settings `B:\EXAMPLECORP-CONFIG\dcc\.env.production`, and the key ring `keys.json` with `audit-seal.key` (the encrypted values in a restored database cannot be read without the key ring). The owner's weekly copy of `B:\EXAMPLECORP-BACKUP` carries the dumps, because the folder is inside it. What the root repository's script should add is listed in the report of 2026-12-09; the root repository is changed by its own owner, not from here.
