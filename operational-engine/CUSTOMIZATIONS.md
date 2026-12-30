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
   `ENGINE_PROVIDER=postiz`, `POSTIZ_BASE_URL=http://localhost:4007/api/public/v1`, `POSTIZ_API_KEY=<the key>`, `DCC_ENGINE_PROVEN_NETWORKS=bluesky`.
5. Check the adapter against it (from the repository root):
   `POSTIZ_BASE_URL=http://localhost:4007/api/public/v1 POSTIZ_API_KEY=<the key> npm run verify:live -w @dcc/engine-client`

Stop: `docker compose -f compose.postiz.yml --env-file postiz.env down` (add `-v` to delete its data too).

## Run an image built from the engine (proved 2026-11-16, same code as the stock image)

The stock image has no source on disk. To run our own build, build it from the engine at the pinned tag with the **same recipe upstream
uses** (`Dockerfile.dev`, `--build-arg NEXT_PUBLIC_VERSION=<tag>`), then point the compose file at it:

1. In `operational-engine/postiz-app/` (the engine clone): `git worktree add <folder outside the repository> v2.25.3`, then in that folder
   `docker build -f Dockerfile.dev --build-arg NEXT_PUBLIC_VERSION=v2.25.3 -t dcc-postiz:v2.25.3-local .`
   (about 15 minutes, about 7 GB on disk; Docker Desktop needs at least 8 GB of memory).
2. In `postiz.env` set `POSTIZ_IMAGE=dcc-postiz` and `POSTIZ_VERSION` to the tag you built (for the pinned engine, the first 8 characters of `ENGINE-PIN`; the compose file refuses to start without it and never falls back to the upstream image), then run the `up -d` of step 2 above. Only the Postiz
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

Code: engine branch `feat/dawit/engine-admin-sso` (`apps/backend/src/services/auth/`: `auth.service.ts`, `sso-admission.ts` with its spec, `providers/oauth.provider.ts`; the refusal message in `apps/frontend/src/components/auth/register.tsx`). Settings: the `POSTIZ_OAUTH_*` block of `compose.postiz.yml` and `postiz.env.example`. Needs an image built from that branch; the stock image has the generic sign-in but not the rule below.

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

## Changes of 2026-12-14 (engine pull requests `DawitBK/postiz-app#6` and `#7`, pinned at `d18a0b2e`)

Found by the first live take-down on Bluesky: DCC asked the engine to delete the post it had made, and the engine answered that Bluesky offers no way. That was wrong. Bluesky does allow it, the engine simply had no Bluesky entry in its list of per-network actions.

| Change                                                                                                                                                                                                                         | Why                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New `actions/bluesky.actions.ts`: removing a post signs in to the account with its stored (encrypted) login and deletes the post by its `at://` address. Hiding, replying and the other inbox actions stay "not supported yet" | The system must be able to take down a post it made. A post the engine published for a company has to be removable from DCC, not only in the Bluesky app |
| The inbox lookup passes the account's stored login details to the network action                                                                                                                                               | Bluesky is the one network that signs in with a stored handle and app password, not a token                                                              |
| `package.json` overrides raise `cross-spawn`, `ws` and `dompurify` to fixed versions (engine PR 7)                                                                                                                             | The engine's own security check started failing on new advisories (1 critical, 6 high); with the overrides no high or critical finding remains           |

Proof: four specs in `actions.spec.ts`, and `scripts/verify/bluesky-live-e2e.mjs`, which posts one labelled post, has DCC take it down, and reads the public feed to confirm it is gone.

## Changes of 2026-12-14, second round (engine pull requests `DawitBK/postiz-app#8` and `#9`, pinned at `92650268`)

| Change                                                                                                                                                                                                                             | Why                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bluesky inbox reader (`inbox/readers/bluesky.inbox.ts`): reads the replies under the account's published posts (six levels deep), tells the account's own replies apart, and answers a reply with Bluesky's thread root and parent | DCC could post to Bluesky but not read or answer what people replied                                                                                                           |
| Bluesky actions: hide a reply (added to the thread gate of the post, keeping who may reply and replies already hidden), block a person (a block record, skipped when already blocked, never the account itself)                    | The two moderation calls Bluesky offers. Deleting other people's replies is not offered because Bluesky has no such call; direct messages are not read (separate chat service) |
| One shared set of signed-in Bluesky sessions (`inbox/bluesky.session.ts`, `bluesky.connections.ts`), kept 20 minutes and replaced once when Bluesky refuses one                                                                    | Reading comments every few minutes must not mean a sign-in every few minutes (Bluesky limits sign-ins per day)                                                                 |
| `package.json` overrides: 20 more packages raised to their fixed versions inside the same major; `next` and `eslint-config-next` 16.4.2 to 16.4.6                                                                                  | Audit findings (79 to 31). The 31 left each need a major version jump of a package the engine only gets through another package, or have no fixed version                      |

Found in a second review and fixed in engine pull request `#11` (pinned at `5fe6afb3`): posts were read from Bluesky one after the other (about 0.5 to 0.8 s each, so "hide" and "answer", which look back 90 days, would have waited tens of seconds), now five at a time in the order of the posts; and reading in parallel would have signed in five times at once, so simultaneous calls now share one sign-in.

Proof: `bluesky.inbox.spec.ts` and the Bluesky block of `actions.spec.ts` (65 specs in `integrations`), engine checks on both pull requests, and the engine started from the merged image. Proven live on 2026-12-15 with `pnpm check:bluesky-live` (engine repository, `scripts/checks/`): reading a reply, answering it, hiding it. Not proven live: blocking another person, which would act on someone else's account; the unit tests cover it.

## Changes of 2026-12-28 (engine pull request `DawitBK/postiz-app#18`, pinned at `4f99b8a8`)

Text that holds half of a two-part character (a lone surrogate, for example a cut-off emoji) could not be saved: the database query engine refused the query and the request ended in a 500. `PrismaService` now replaces each lone surrogate with U+FFFD before a query runs (`database/prisma/well.formed.ts`); whole characters, emoji and Amharic are left as they are. No migration, no setting. Proof: the image built from `4f99b8a8` saves a draft with one broken character, two in a row and one at the very end (201 each; the pin before it answered 500), and the DCC network lab passes 11 of 11 files (86 tests passed, 7 expected failures).

## Changes of 2026-12-29 (engine pull requests `#19`, `#20`, `#21`, pinned at `9e269eb4`)

- **`#21` node-forge 1.5.0**: raises one package that carried two new high advisories. No setting.
- **`#19` feed links**: the automatic-posting feed reader now checks every address a feed leads to before opening it (`autopost.service.ts`, `public.fetch.ts`, `webhook.url.validator.ts`). No setting.
- **`#20` Telegram**: when Telegram answers "too many requests" the engine waits the time it is told and tries again, and the post is not shown as failed while it is still being tried. This is a new workflow version, `V113` (`post.workflow.v1.1.3.ts`); No migration.

Proof on 2026-12-29: engine checks on the three pull requests; the engine built from `9e269eb4` (`dcc-postiz:9e269eb4`) ran DCC's network lab (all test files passed, the same seven expected failures as on `4f99b8a8`), and a Telegram stand-in that answered "too many requests" twice in a row (retry after 6 seconds) left the engine's post in the queue for about 14 seconds, never in an error state, and put out exactly one copy. Not proven: a real Telegram channel, and posts that were already running under the older workflow when the engine was replaced.
