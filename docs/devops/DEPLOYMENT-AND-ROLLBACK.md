# Deployment and rollback

Owner: Dawit. **Nothing is deployed to a server yet; everything that does not need the server is built and proven (see "The tools").** The procedure below was rehearsed end to end on the mirror (this PC) on
2026-11-14; the record is at the end. No production or live service is changed without the owner's explicit go-ahead, and
deployments are manual (decision D-20).

## Release

1. `release/x.y.z` is cut from `develop` (GIT-WORKFLOW); only fixes and documentation go in.
2. CI green; UAT on the test environment ([UAT scripts](../testing/UAT-SCRIPTS.md)); security checks signed off by Dawit.
3. Merge to `main`, tag `vx.y.z`.

## The tools (all in `scripts/deploy/`, each proven and tested; none prints a secret)

| Tool                                     | What it does                                                                                                                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preflight.mjs --env <file>`             | Runs the API's own start-up checks on the environment file, then the key file, the media folder, the alerts and (`--connect`) the database, the SSO and the engine. Names only, PASS / WARN / FAIL |
| `start.mjs all\|backend\|web\|stop`      | Starts or stops the two processes under the supervisor (a copy of the one SSO runs): restart on exit, restart a hung one, one copy only, logs in `DCC_LOG_DIR`                                     |
| `backup-all.mjs`                         | The database dump with its manifest and the audit head, the media folder, a week of dumps kept, `last-success.txt`                                                                                 |
| `deploy.mjs` (`npm run deploy:release`)  | The release of this page in order, stopping at the first failure; `--dry-run` shows the plan; `--rollback-on-failure` returns to the previous commit after a failure past the migrations           |
| `restart.mjs`, `verify-release.mjs`      | Restart through the scheduled tasks (or directly where there are none); verify by the answers (ready, the page's title, the API through the web process, `--public` through Apache)                |
| `scripts/windows/register-dcc-tasks.ps1` | Registers DCC-Backend and DCC-Web **at boot** (not at sign-in) and DCC-Backup every 4 hours                                                                                                        |
| `infra/apache/dcc-route.conf`            | The Apache lines for `/dcc`, production ports                                                                                                                                                      |
| `.env.production.example`                | The environment file, every name, with what each is for. The placeholders in it are refused by the API and by the preflight                                                                        |

## First deployment only

| Step                                                                                                                                                                                                                                                                                                                                                                                                 | Where it is written                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Server environment file, outside the repository, from `.env.production.example` with every value replaced; then `npm run preflight -- --env <file> --connect`                                                                                                                                                                                                                                        | [ENVIRONMENTS](ENVIRONMENTS.md)                                                         |
| Key file and `SECRETS_PROVIDER=key-file`                                                                                                                                                                                                                                                                                                                                                             | [SECRETS-AND-KEYS](SECRETS-AND-KEYS.md)                                                 |
| Database roles and the empty database: `npm run db:bootstrap`                                                                                                                                                                                                                                                                                                                                        | this file, step 4                                                                       |
| Register DCC in the SSO, require two factors, first administrator                                                                                                                                                                                                                                                                                                                                    | [PRODUCTION-CLIENT-REGISTRATION](../identity-and-sso/PRODUCTION-CLIENT-REGISTRATION.md) |
| **Create the first group** (a new production database has none, and the dev seed refuses production, so nobody would hold any role): as `dcc_owner`, `insert into groups (name, slug) values ('<Group name>', '<DCC_DEFAULT_GROUP_SLUG>') on conflict (slug) do nothing;` (the slug is `examplecorp` unless `DCC_DEFAULT_GROUP_SLUG` says otherwise). Found on the first live deployment, 2026-11-30 | this file; the record                                                                   |
| Apache route `/dcc` (API 7716, web 7717), HTTPS: `infra/apache/dcc-route.conf`                                                                                                                                                                                                                                                                                                                       | same pattern as `/dms` and `/gms` on the Group server                                   |
| Scheduled tasks: `register-dcc-tasks.ps1` (API and web at boot, backup every 4 hours) and the audit checkpoint once a day                                                                                                                                                                                                                                                                            | [BACKUP-AND-RECOVERY](BACKUP-AND-RECOVERY.md), [AUDIT](../security/AUDIT.md)            |
| Metrics token and the Prometheus scrape job                                                                                                                                                                                                                                                                                                                                                          | [OBSERVABILITY](OBSERVABILITY.md)                                                       |

## Deploy (every release)

One command does steps 1 to 9 below, in order, and stops at the first failure: `npm run deploy:release -- --env <file> --backup-dir <folder>` (add `--dry-run` first to read the plan). The steps, for the person who does them by hand or has to understand a stop:

1. **Back up** the database: `node scripts/db/backup.mjs <folder>`. Keep the dump and its manifest.
2. **Check the audit trail before touching anything:** `node portal/backend/dist/platform/audit/checkpoint-cli.js verify`.
   A mismatch stops the deployment: it is a security incident.
3. Check out the tag on the server; `npm ci`; `npm run build`.
4. Make sure the environment file is complete. The API checks it at start and refuses to run with a problem, naming it.
5. Apply migrations **as `dcc_owner`**: `npm run db:migrate`. Migrations are forward-only; each runs in a transaction.
6. Restart the two Node processes (API on 7716, web on 7717). The web app must be **rebuilt**, not only restarted, when
   `DCC_API_INTERNAL_URL` or `DCC_WEB_BASE_PATH` changed: Next.js fixes them at build time.
7. **Verify**, in this order:
   - `GET /api/health/ready` answers `{"status":"ok","checks":{"database":"up"}}`, directly and through the web address;
   - the sign-in page opens and says what it should (look at the page, not only at the status code);
   - sign in; `/api/me` shows the right person and roles;
   - one read screen works (companies);
   - `checkpoint-cli.js write`, then `verify`: all agree.
8. Take a second backup (the state right after the deployment).
9. Record the version, the time, who deployed and the result.

## Rollback

- **Code only, the usual case.** Check out the previous tag, `npm ci`, `npm run build`, restart, verify as in step 7.
  This is safe **because every migration must be additive**: new tables, new columns with a default, new functions. The previous
  code must keep working on the new schema. Proven for this release, see the record below.
- **Rule for every migration** (reviewed in every pull request): never drop or rename a table or column, and never add a
  required column without a default, in the same release that stops using the old shape. Removing something takes two releases:
  first stop using it, then remove it.
- **If the data itself is wrong** (a migration damaged it): stop the API, restore the pre-deployment backup into a **new**
  database, compare it with the manifest, switch the connection, start. This loses what was written since the backup: the owner
  decides. Procedure: [BACKUP-AND-RECOVERY](BACKUP-AND-RECOVERY.md).
- After any rollback: verify as in step 7, and write down what happened.

## Rehearsal record: mirror, 2026-11-14

Environment: the mirror on Dawit's PC (`.env.mirror`: production mode, database `dccprod` on the native PostgreSQL 17, backend
9716, web 9717 under `/dcc`). From `main` at `5b72fe2` (4 migrations applied) to the branch `chore/dawit/lead-tasks`.

| Step                          | What happened                                                                                                                                                                                                               |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup before                 | dump and manifest written. The manifest had no audit head because the old schema has no `audit_head()`: the script warned and carried on                                                                                    |
| Build                         | `npm run build:mirror`: packages, backend, web. Passed                                                                                                                                                                      |
| Migrate                       | 7 migrations applied (4 of Harper's modules, 3 of this release), 4 already up to date                                                                                                                                       |
| Start                         | backend ready in under 20 seconds; web ready                                                                                                                                                                                |
| Health                        | ready directly and through the web address under `/dcc`                                                                                                                                                                     |
| No session                    | `/dcc/api/me` answers 401 in the standard error shape                                                                                                                                                                       |
| Cross-site request            | a POST from another origin is refused with 403                                                                                                                                                                              |
| Metrics without a token       | 404 (off unless a token is set)                                                                                                                                                                                             |
| Sign-in page                  | title and sign-in text present in the page                                                                                                                                                                                  |
| Audit checkpoint              | `write` then `verify` against the copy: all agree                                                                                                                                                                           |
| Backup after                  | dump and manifest, this time with the audit head                                                                                                                                                                            |
| **Defect found**              | with the mirror SSO stopped, `GET /api/auth/login` answered a bare 500. Fixed the same day: it now returns to `/dcc/?error=signin_unavailable`, the page shows the message, the log has the cause. Re-checked on the mirror |
| **Rollback, tests**           | the previous release's code (`5b72fe2`) with the three new migrations added: all of its 170 backend tests pass on the new schema                                                                                            |
| **Rollback, live**            | stopped the new backend, started the previous release's build against the migrated `dccprod`: ready, 52 routes, health through the web address, no errors in its log                                                        |
| Roll forward                  | stopped the old build, started the new one: ready                                                                                                                                                                           |
| Restore (on development data) | restored a dump into `dcc_restore_check`: audit head equal to the manifest (event 17, same hash), chain verifies, row counts equal                                                                                          |

**Added later the same day:** the backend was started in production mode (the mirror settings) on a key file and answered;
a broken and a missing key file each stopped the start with a clear log line (after a logger fix). Sign-in was proven in a real
browser on the development setup, not on the mirror: the mirror SSO is read-only because its licence expired on 2026-11-05.

**What this rehearsal did not cover, and still must be done on the test server:** a sign-in through the SSO on the
production-shaped setup, the Apache route, HTTPS, the scheduled tasks, and a supervisor that restarts the processes after a
failure or a reboot.

## The process supervisor, boot start and logs (written 2026-11-29)

The supervisor is the Group's own (`scripts/supervisor/`, a copy of `SSO/deploy/supervise*.cjs`: never edit the copy). It restarts a process that exits, with 1, 2, 4 ... 30 seconds of back-off; it kills and restarts one that is up but no longer answers `GET /api/health/live` (liveness only, so a database outage does not make it restart-loop an API that is correctly waiting); and it lets only one copy run. **Proven on 2026-11-29 on spare ports:** both processes started hidden and answered; the API's process tree was killed and it was back and healthy within seconds (`restarts: 1` in its state file); `stop` ended both supervisors and their processes. Logs, locks and state files are in `DCC_LOG_DIR` (rotated at 5 MB); each line the API writes is one JSON object with a `requestId`.

**Not done, and why:** the registered scheduled tasks and the Apache route could not be tried on this PC without changing the Group's mirror Apache and registering tasks for the owner's account; the scripts are syntax-checked and the rest of their path (the supervised start, the health probe, the verify step, the backup) is proven above. Log shipping to a central store needs that store to exist (decision D-04), and so does the host itself.

## Rehearsal record: mirror, 2026-11-29 (the release script itself)

The mirror was released with `scripts/deploy/deploy.mjs --allow-mirror` (preflight, backup, audit chain, build, three migrations, restart under the supervisor, verify, audit checkpoint, backup): all nine steps passed. The old mirror code kept running on the new schema until the restart, which is the additive-migration rule proven again. A first attempt stopped at the audit step with a checkpoint mismatch and changed nothing; read-only checks and a repeat passed (cause not proven, probably a cold network share). Record and the browser pass (462 page loads, 0 findings): 2026-11-29-MIRROR-RELEASE-REHEARSAL-AND-PASS.
