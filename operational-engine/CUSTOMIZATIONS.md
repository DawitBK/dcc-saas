# What we changed from upstream Postiz, and how to run it

Pinned release: see `VERSION` (v2.25.3). Upstream file: `docker-compose.yaml` at that tag.

## Differences in `compose.postiz.yml`

| Upstream                                             | Here                                                                          | Why                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| image tag `latest`                                   | the pinned tag (`POSTIZ_VERSION`, default from `VERSION`)                     | `latest` moves; a moving engine cannot be verified                      |
| port `4007` open on every network interface          | bound to `127.0.0.1` only                                                     | only DCC on the same host talks to the engine                           |
| `DISABLE_REGISTRATION: false`                        | `true` by default                                                             | only engine administrators get an account                               |
| passwords and the JWT secret written in the file     | read from `postiz.env` (development placeholders as defaults)                 | no real value in Git                                                    |
| Sentry Spotlight, Temporal UI, Temporal admin tools  | removed                                                                       | not needed to run; fewer open ports (8969, 8080, 7233 closed)           |
| Temporal port `7233` published                       | not published                                                                 | internal to the engine                                                  |
| two networks, fixed container names                  | one network, names from the compose project `dcc-engine`                      | does not collide with another Postiz on the same computer               |
| anonymous volumes for Temporal's database and search | named volumes                                                                 | data survives a `down`; removed only with `down -v`                     |
| dozens of empty variables for networks we do not use | only X, LinkedIn, Facebook/Instagram, YouTube, TikTok                         | the six networks of the proposal                                        |
| `STORAGE_PROVIDER: local` fixed                      | `${STORAGE_PROVIDER:-local}` plus the `CLOUDFLARE_*` values from `postiz.env` | media storage can be chosen later without editing this file (issue #42) |

`dynamicconfig/development-sql.yaml` is copied unchanged from upstream (Temporal needs it).

No Postiz source code is in this repository. Code changes (the unified inbox, W-08) live in the engine `DawitBK/postiz-app`.

## Run it on a developer computer (proved 2026-11-14)

1. Docker Desktop running. In `operational-engine/`: `cp postiz.env.example postiz.env`, then for a local start set
   `DISABLE_REGISTRATION=false` and `NOT_SECURED=true` in it (no HTTPS on a developer computer).
2. `docker compose -f compose.postiz.yml --env-file postiz.env up -d`. The first start downloads about 3 GB and takes a few minutes.
3. Open `http://localhost:4007`, create the one engine administrator account, then set `DISABLE_REGISTRATION=true` and run step 2 again.
4. In Postiz: Settings, Public API: copy the API key. Put it in DCC's `.env` (never in Git):
   `ENGINE_PROVIDER=postiz`, `POSTIZ_BASE_URL=http://localhost:4007/api/public/v1`, `POSTIZ_API_KEY=<the key>`, `DCC_ENGINE_ALLOW_UNVERIFIED=true`.
5. Check the adapter against it (from the repository root):
   `POSTIZ_BASE_URL=http://localhost:4007/api/public/v1 POSTIZ_API_KEY=<the key> npm run verify:live -w @dcc/engine-client`

Stop: `docker compose -f compose.postiz.yml --env-file postiz.env down` (add `-v` to delete its data too).

## Run an image built from the engine (proved 2026-11-16, same code as the stock image)

The stock image has no source on disk. To run our own build, build it from the engine at the pinned tag with the **same recipe upstream
uses** (`Dockerfile.dev`, `--build-arg NEXT_PUBLIC_VERSION=<tag>`), then point the compose file at it:

1. In `operational-engine/postiz-app/` (the engine clone): `git worktree add <folder outside the repository> v2.25.3`, then in that folder
   `docker build -f Dockerfile.dev --build-arg NEXT_PUBLIC_VERSION=v2.25.3 -t dcc-postiz:v2.25.3-local .`
   (about 15 minutes, about 7 GB on disk; Docker Desktop needs at least 8 GB of memory).
2. In `postiz.env` set `POSTIZ_IMAGE=dcc-postiz` and `POSTIZ_VERSION=v2.25.3-local`, then run the `up -d` of step 2 above. Only the Postiz
   container is recreated; its database, uploads and the API key stay.
3. Check with `npm run verify:live -w @dcc/engine-client`. To go back to the stock image, delete the two lines and run `up -d` again.

A change to the engine goes on a `feat/wren/<topic>` branch of `DawitBK/postiz-app` and into the base branch `postiz-develop` (cut from the pinned
tag) by pull request; build `postiz-develop` the same way and give the image its own tag.

## The practice network (development and tests only)

The engine can carry a "Practice network" channel type that publishes to a pretend network, so a post can be proven end to end without a developer app. It is off unless `POSTIZ_PRACTICE_NETWORK=true`, never for a real host, and the pretend network is the compose service `practice-network` (profile `practice`). Steps and what it does and does not prove: [PRACTICE-NETWORK](../docs/engine/PRACTICE-NETWORK.md).

## How the engine repository is governed (2026-11-29: exactly like GMS and DMS)

The engine is our own code: the repository `DawitBK/postiz-app`, cloned at `operational-engine/postiz-app` (git-ignored in DCC, never copied into it). Its integration branch is `postiz-develop`; the rules, the CI and the owners are in the repository itself (`CLAUDE.md`, `.github/`).

| What                       | How                                                                                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work                       | on a branch of the clone; `node scripts/engine/engine-repo.mjs push` (never `postiz-develop` or `main` directly, never forced)                                                                                                                                                                                      |
| Review and CI              | a pull request into `postiz-develop`; its CI runs `verify` (frozen install, specs, the three-app build that the image also runs) and `security` (`pnpm audit --prod --audit-level=high` and the same secret scan as DCC); code owners as in `.github/CODEOWNERS`                                                    |
| What is pulled             | `node scripts/engine/engine-repo.mjs sync` fast-forwards only and never overwrites uncommitted work; a change that arrives is a change to review                                                                                                                                                                    |
| What DCC is tested against | `operational-engine/ENGINE-PIN` (repository, branch, full commit). Taken by `engine-repo.mjs pin` only from a clean clone at the tip of `postiz-develop`; changed by a DCC pull request. `scripts/engine/verify-pin.mjs` checks that the pinned commit is on `postiz-develop` and that the engine's CI passed on it |
| The image                  | `engine-repo.mjs image` builds `dcc-postiz:<first 8 of the pin>` from the pinned commit, so what runs is what was tested                                                                                                                                                                                            |

**Pinned (2026-11-29):** the governance pull request is merged, `ENGINE-PIN` records commit b1ea2e4b (3a603245 was the merge of pull request 3) and the DCC CI job `engine-pin` is part of CI. The last audit advisory (zod 3.x, GHSA-mrhx-c7xc-m3w5) was fixed by moving the engine to zod 4.6.7: 28 files import `zod/v3` (same behaviour as 3.x), the HeyGen form uses zod 4 directly, the agent chat file has explicit callback types. The AI-agent and chat tools are code DCC never uses; they are checked by `pnpm run test:ai-tools` in the engine's CI and were called live through the engine's tool endpoint ; not tried: a real language model.

## What the engine adds to the pinned release (all in `DawitBK/postiz-app`, base branch `postiz-develop`)

| Change                                                                                                                                                                                      | Pull request | Image proven                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Practice network (a pretend network, off unless `POSTIZ_PRACTICE_NETWORK=true`)                                                                                                             | earlier      | 2026-11-24                                                                                                                                                                          |
| Unified inbox: readers for Facebook, Instagram, LinkedIn (page and profile), YouTube, X and the practice network (TikTok says plainly that it has none)                                     | earlier      | 2026-11-24                                                                                                                                                                          |
| Engine administrator sign-in through the Group's SSO, with PKCE                                                                                                                             | 1            | 2026-11-28 (proof 9 of 9)                                                                                                                                                           |
| Moderation, take-down, capabilities and the developer-app report (`/inbox/moderate`, `/posts/:id/remove-from-network`, `/capabilities`, `/providers`), one actions class per network family | 2            | 2026-11-29: image `dcc-postiz:actions-1` builds (the type-check), 15 specs pass inside it, and the whole path was walked through DCC against the practice network (21 of 21 checks) |

Anything not in this table is stock Postiz v2.25.3. The compose file passes every network's developer-app names to the engine (`scripts/engine/engine-apps.mjs` sets and checks them without printing a value; `docs/engine/DEVELOPER-APPS-PLUG-IN.md`).

## What is proven and what is not

Proven on 2026-11-14 against Postiz v2.25.3 running from this file: the stack starts; an account and an API key can be made;
DCC's adapter lists channels and posts, a wrong key is refused, an unknown channel is refused before anything is sent, an engine
that does not answer is reported as "outcome unknown".

On 2026-11-15 the upload address (`POST /upload`, one file) was tried by hand with the API key: it stored a picture and answered with an id and a path, which is what the adapter's media upload expects.

**Not proven:** connecting a real social network (each needs that network's developer app: tasks W-02, D-11), a real post,
scheduling and deleting a post, media, the inbox (W-08, in the engine). To prove a post once a channel is connected, run step 5 with
`POSTIZ_VERIFY_CHANNEL_ID=<channel id>`: it schedules one post a year ahead, finds it and deletes it.

The server installation (WSL2 Ubuntu, HTTPS, backups of the engine's volumes) is not done: there is no test server yet.

## Engine administrator sign-in through the Group SSO (W-07)

Code: engine branch `feat/daniel/engine-admin-sso` (`apps/backend/src/services/auth/`: `auth.service.ts`, `sso-admission.ts` with its spec, `providers/oauth.provider.ts`; the refusal message in `apps/frontend/src/components/auth/register.tsx`). Settings: the `POSTIZ_OAUTH_*` block of `compose.postiz.yml` and `postiz.env.example`. Needs an image built from that branch; the stock image has the generic sign-in but not the rule below.

| Upstream                                                                                                                                     | Here                                                                                                                                                                                      | Why                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| With `DISABLE_REGISTRATION=true` the generic OAuth sign-in still creates a new organisation and user for anybody the identity provider knows | It never creates one when registration is closed. It signs in only a person who **already has an account here** with the same e-mail, and only if the SSO says the e-mail is verified     | the engine has a handful of administrators, made by hand; the SSO knows the whole group                                         |
| A person with no account is sent on to the registration screen                                                                               | They get "This account has no access to the engine. Ask an engine administrator to create your account first." and a link back to sign in                                                 | one plain message, the same for every reason, so nobody can tell who has an account                                             |
| No PKCE: the authorization request carries no code challenge                                                                                 | PKCE (S256) on by default; the verifier is derived from the login state under the server secret (`pkce.ts`), so no per-login storage is needed; `POSTIZ_OAUTH_PKCE=false` switches it off | the Group SSO refuses a request without it ("Authorization Server policy requires PKCE"), found by the first real-browser proof |
| Scope fixed to `openid profile email`                                                                                                        | `POSTIZ_OAUTH_SCOPES` (same default)                                                                                                                                                      | an SSO that needs another scope                                                                                                 |
| (none)                                                                                                                                       | `POSTIZ_OAUTH_ALLOWED_EMAILS`: an optional allow list on top                                                                                                                              | limit the SSO to named people even when other accounts exist                                                                    |

Unchanged: the callback is `FRONTEND_URL/settings` (register exactly that redirect address for the client `dcc-engine` in the SSO), and the SSO's user-info answer must carry `sub`, `email` and `email_verified`. Proof: `scripts/verify/engine-sso-signin.mjs`.

## Changes of 2026-12-01 (engine pull request `DawitBK/postiz-app#5`, pinned at `fd560ea3`)

Found by the first real posts through DCC (the record); each has a spec in the engine.

| Change                                                                                                                                                                                                                                                              | Why                                                                                                                                                                                        | Where (engine)                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An upload the engine itself stored is read from its own disk (`own.upload.ts`), by the shared readers and by Bluesky, Mastodon and Pinterest                                                                                                                        | On a loopback host the engine's address is blocked by its own SSRF guard and nothing listens there from inside the container: every picture, video and audio file failed with "Blocked IP" | `libraries/nestjs-libraries/src/integrations/own.upload.ts`, `social.abstract.ts`, `social/bluesky                                                                                              | mastodon | pinterest.provider.ts` |
| Bluesky's video refusal is reported with Bluesky's own reason                                                                                                                                                                                                       | "missing jobId" told nobody that the account's e-mail was not verified                                                                                                                     | `social/bluesky.provider.ts`                                                                                                                                                                    |
| **Four lists of allowed file types agree** and take phone video (.mov, .webm), audio files (MP3, M4A, WAV, OGG, FLAC) and documents (PDF, DOCX, XLSX, PPTX): the upload validation, the local storage, the Cloudflare storage, and the file ending a post may carry | They had drifted; a real .mov upload and a post carrying it were refused with 400                                                                                                          | `upload/custom.upload.validation.ts`, `upload/local.storage.ts`, `upload/cloudflare.storage.ts`, `helpers/utils/valid.url.path.ts`; specs `upload.allowlists.spec.ts`, `valid.url.path.spec.ts` |
| Size limits for audio (40 MB) and documents (50 MB)                                                                                                                                                                                                                 | A type without a limit is refused as unsupported                                                                                                                                           | `upload/custom.upload.validation.ts`                                                                                                                                                            |

Not changed, on purpose: Bluesky and most providers still recognise a **video** only by its `.mp4` ending; DCC says per network which video types it sends (`videoTypes` in the registry).
