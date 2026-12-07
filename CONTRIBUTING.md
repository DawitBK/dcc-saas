# Contributing to DCC

Short version: small branches, one reviewer, green CI, tests and docs included.

## The rules that matter

1. **Do not push to `main`.** Open a pull request.
2. **One branch per task**, named `<type>/<what>`: `feature/company-registry-api`, `fix/nav-focus`, `docs/engine-guides`.
   Types: `feature fix hotfix release docs infra chore refactor test`.
3. **Commit messages are conventional:** `feat: add company registry endpoints`, `fix: ...`, `docs: ...`, `test: ...`, `chore: ...`, `ci: ...`, `refactor: ...`.
4. **Keep your branch current:** `git fetch && git rebase origin/main` (your own branch only; never rewrite a shared branch).
5. **One review is the norm.** Changes to the security-critical areas in [CODEOWNERS](.github/CODEOWNERS) need the code owner.
6. **Do not edit a migration that has been merged.** Add a new one. Migrations are plain SQL in `portal/backend/migrations/`
   ([ADR-0005](docs/architecture/decisions/ADR-0005-kysely-sql-migrations.md)).
7. **Tests prove behaviour.** A bug fix includes a test that fails without the fix.
8. **Never commit** secrets, `.env` files, real people's data, or real account inventories. CI scans for secrets, but you are the first line.

## The boundaries the code enforces

These are not style preferences; each one is checked by a test or a lint rule, and a change that crosses one will not pass CI.

- Company data is read and written only inside `TenantDb.run(...)`, which sets the tenant for PostgreSQL row-level security. The API connects as a role that cannot bypass it.
- Nothing is published except through `GovernedEngine` (`portal/engine-client`): the approval gate. Do not call the engine from anywhere else.
- Nobody approves their own content.
- The browser holds only an HttpOnly session cookie; tokens never reach the page.

Read [the architecture](docs/architecture/ARCHITECTURE.md) and [the security standards](docs/security/SECURITY-STANDARDS.md) before touching `portal/backend/src/platform/`.

## Before you open a pull request

```bash
npm run format:check && npm run lint && npm run build:packages && npm run typecheck && npm test && npm run build
```

The tests need a PostgreSQL server; `npm run setup` starts one in Docker (see the [README](README.md)).

## Questions and decisions

Open an issue with the _Decision needed_ template. Do not guess at business rules; record the answer in the issue and in the document it changes.
