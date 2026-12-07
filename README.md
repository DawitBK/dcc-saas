# DCC: Digital Communications Control Center

[![CI](https://github.com/DawitBK/dcc-saas/actions/workflows/ci.yml/badge.svg)](https://github.com/DawitBK/dcc-saas/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A governance portal for an organisation's official social media accounts. One place where every account is registered, every post is approved by the right people before it can be published, and every action is on record.

This is the **company-neutral edition** ("Example Corp") of a product built for a group of companies: the same code, with the company's names, data and internal project records removed. It is generated from the source project by a script that renames, drops what is private and patches what a rename cannot express; a few files (this README, the licence, contributing and security notes, the documentation index) are written for the edition. Its siblings are [sso-saas](https://github.com/DawitBK/sso-saas), [dms-saas](https://github.com/DawitBK/dms-saas) and [gms-saas](https://github.com/DawitBK/gms-saas).

## What it does

- **Companies and brands under one group.** A group of companies, each with its own brands, social accounts, people and roles. Eleven roles (four held at group level, six at company level, and the read-only auditor at either) are defined in [`portal/contracts/src/roles.ts`](portal/contracts/src/roles.ts); a company-level role can never be widened implicitly.
- **An approval gate nothing can walk around.** Content is drafted, reviewed and approved under a policy per company and content category; nobody who wrote any version of a post may review or approve it. Publishing goes through one gate, `GovernedEngine` ([`portal/engine-client/src/governed.ts`](portal/engine-client/src/governed.ts)), which refuses anything that was not approved. See [BYPASS-PREVENTION](docs/engine/BYPASS-PREVENTION.md).
- **Twelve networks in one registry** ([`portal/contracts/src/networks.ts`](portal/contracts/src/networks.ts)): Facebook, Instagram, LinkedIn, YouTube, TikTok, X, Threads, Bluesky, Mastodon, Telegram, Pinterest and Discord. Each network's limits and settings are checked before a post is approved, so a post is not approved and then refused by the network.
- **Incidents, alerts, a unified inbox and reports.** Incident playbooks, alerts and comments and messages with response clocks and moderation, and reporting.
- **An audit trail that shows tampering.** Every action is written to an append-only, hash-chained log ([ADR-0011](docs/architecture/decisions/ADR-0011-audit-hash-chain.md)). `npm run audit:checkpoint` records the event count and the newest hash in two places and verifies every earlier checkpoint, so rewriting history in the database is detected rather than silently accepted.

## How it is built

```
 Browser ──▶ portal/frontend (Next.js) ──▶ portal/backend (NestJS) ──▶ PostgreSQL (company isolation by row-level security)
                                         │  │
          an OpenID Connect provider ◀───┘  └─▶ operational-engine (Postiz) ──▶ the social networks
          (sign-in only; DCC stores no passwords)        a separate service, never the source of truth
```

| Decision                                          | What it means                                                                                                                                                                                   | Record                                                                                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Company isolation is enforced by the database     | Every query on company data runs inside `TenantDb.run(...)`; the API connects as a role that cannot bypass row-level security. Tests attack the boundary.                                       | [ADR-0002](docs/architecture/decisions/ADR-0002-postgres-rls-tenancy.md)                                                                         |
| Sign-in is delegated; sessions live on the server | OIDC authorization code with PKCE. The browser holds only an HttpOnly session cookie; tokens never reach the page. In production the API refuses to start with two-factor sign-in switched off. | [ADR-0003](docs/architecture/decisions/ADR-0003-oidc-server-sessions.md)                                                                         |
| A modular monolith, no broker                     | One process, one database, clear internal boundaries; no Redis or message queue until a real requirement needs one.                                                                             | [ADR-0001](docs/architecture/decisions/ADR-0001-modular-monolith.md), [ADR-0004](docs/architecture/decisions/ADR-0004-no-broker-no-redis-yet.md) |
| The publishing engine is a separate service       | The portal talks to an interface, so the engine can be swapped; the engine executes only what the portal authorised.                                                                            | [ADR-0006](docs/architecture/decisions/ADR-0006-postiz-separate-service.md)                                                                      |
| Migrations are plain SQL                          | 38 migrations in [`portal/backend/migrations`](portal/backend/migrations); a merged one is never edited.                                                                                        | [ADR-0005](docs/architecture/decisions/ADR-0005-kysely-sql-migrations.md)                                                                        |

All eleven architecture decisions are in [docs/architecture/decisions](docs/architecture/decisions/README.md); the full documentation index is [docs/README.md](docs/README.md).

## Repository layout

| Path                          | What                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `portal/frontend`             | The web app people use (Next.js)                                                                  |
| `portal/backend/src/platform` | Identity, tenancy, audit, configuration, health                                                   |
| `portal/backend/src/modules`  | Business modules (companies, social accounts, content, approvals, incidents, alerts, reports ...) |
| `portal/backend/migrations`   | SQL migrations                                                                                    |
| `portal/contracts`            | Roles, permissions and API types shared by the backend and the frontend                           |
| `portal/engine-client`        | How the portal talks to the engine: interface, approval gate, Postiz adapter, a fake engine       |
| `operational-engine`          | Notes, pinned version and deployment files for the customised Postiz, and a practice network      |
| `infra`, `scripts`, `.github` | Local database, monitoring, tooling and CI                                                        |

## Run it

Needs Node 22 and Docker (for PostgreSQL).

```bash
git clone https://github.com/DawitBK/dcc-saas.git && cd dcc-saas
cp .env.example .env            # development values only; read the file before you change anything
npm run setup                   # install, build the shared packages, start PostgreSQL, create the roles and databases, migrate, seed
npm run dev:backend             # the API, http://localhost:7716
npm run dev:frontend            # the web app, http://localhost:7717
```

Sign-in needs an OpenID Connect provider. [sso-saas](https://github.com/DawitBK/sso-saas) works: [register DCC in it](docs/identity-and-sso/DEV-CLIENT-REGISTRATION.md). For work on the API without one, `npm run dev:session` mints a development session (development only; the API refuses it elsewhere).

Publishing needs the engine ([operational-engine/README.md](operational-engine/README.md)). Without it, the portal runs against a fake engine, and `operational-engine/practice-network` is a small fake social network for trying the whole publishing path with no real account.

## What has been checked

These are the repository's own CI steps, run on a clean copy of this edition against a throwaway PostgreSQL 17:

| Check                                       | Result                                                                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run format:check`, `lint`, `typecheck` | clean                                                                                                                                                                             |
| `npm test`                                  | 1,009 passed, 1 skipped, 0 failed: 64 in `contracts`, 49 in `engine-client`, 858 in `backend` (against PostgreSQL), 38 in the practice network, engine tools and deployment tools |
| `npm run build`                             | all four workspaces build                                                                                                                                                         |
| `npm run secrets:scan`                      | no findings                                                                                                                                                                       |

The one skipped test compares the approval-matrix loader with the source project's approval-policy document, which is not part of this edition. The web app has no automated test suite of its own: it is type-checked, linted and built, and exercised through the backend's API tests.

What this edition does **not** claim: that it has been deployed anywhere, that a post has been sent to a real network from it, or that it has been used by anyone. The engine integration is exercised against a practice network and a fake engine; the guides for connecting real networks are in [docs/engine/guides](docs/engine/guides/README.md).

## Licence

MIT, see [LICENSE](LICENSE). The publishing engine, Postiz, is AGPL-3.0 and runs as a separate service; how that is handled is written in [POSTIZ-LICENSING-AGPL](docs/engine/POSTIZ-LICENSING-AGPL.md). To contribute, read [CONTRIBUTING](CONTRIBUTING.md); to report a vulnerability, [SECURITY](SECURITY.md).
