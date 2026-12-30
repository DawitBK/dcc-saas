# Publishing: records, idempotency, and the freeze switch (H-05)

Owner: Harper. The real "sent before?" memory the approval door needs, plus the emergency freeze
switch (FR-15). Built and tested against the **fake engine** (`ENGINE_PROVIDER=fake`). The adapter
has since been run against a live Postiz: a real text post and a real picture reached Bluesky on
2026-11-30 and 2026-12-01 (the record).
No other network has been proven (W-03, ASM-08), so DCC sends only to the networks on the server's list
(next section).

## Only proven networks (decision D-40, 2026-12-25)

`DCC_ENGINE_PROVEN_NETWORKS` names the networks a real post has been published, checked and taken down on, as a comma list of DCC
platform names (`bluesky`). It matters only with the real engine (`ENGINE_PROVIDER=postiz`). An empty list, an unknown name or
a network **without a recorded proof** stops DCC from starting, with the reason. The proofs are in one place,
`portal/contracts/src/proven-networks.ts`: each names the results file that shows it, and a test fails when that file does not say it.
So the setting only chooses from what is proven. Typing a name into a settings file opens nothing. The code is `portal/backend/src/modules/publishing/proven-networks.service.ts`.

| What someone (or a sweep) does                                        | On a network that is not on the list                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Publish now, schedule, or try again                                   | 403 `NETWORK_NOT_PROVEN` in plain words, `publishing.network_refused` in the audit trail. The post stays approved                                                                          |
| The same, when the list changes between the request and the hand-over | Asked again by `GovernedEngine` right before the engine is called: same refusal, and no publish key is left behind                                                                         |
| Nothing: a post already scheduled in the engine                       | Cancelled in the engine at start-up (and every minute), `cancelled` with the reason on the post, `publication.cancelled` audited, the people who may publish are told (`publication.held`) |
| Reply, ask for approval of a reply, approve a reply                   | 403 and audited. A reply waiting for approval keeps waiting. If the list changes after the approval, the request is marked failed and nothing is sent                                      |
| Hide or delete a comment, block a person                              | 403 and audited. Do it in the network's own app                                                                                                                                            |
| The automatic acknowledgement                                         | Not sent. The message stays unanswered and its clock runs                                                                                                                                  |
| **Take a published post down, or cancel a scheduled one**             | **Works**                                                                                                                                                                                  |
| Read posts, comments and figures; "Check with the engine"             | Works. "Check with the engine" records what the engine already did and sends nothing                                                                                                       |

**Why taking down is never refused.** The list limits what DCC makes public. A network is most likely to leave the list because
something went wrong on it, and that is exactly when a wrong post must come down. Taking down only ever makes less public. A
correction works the same way: the old post can be removed, and the corrected one is a new draft that meets the list when it is published.

**Why scheduled posts are recalled.** The engine sends a scheduled post at its time on its own, so a check inside DCC would come too
late. The list can only change with a restart, so the recall runs as soon as DCC is up. A post whose time has already passed is left
alone: it may have gone out, and only the engine's own answer settles it. When the engine will not cancel, the post stays `scheduled`,
`publication.network_hold_failed` is audited once, and DCC tries again every minute. **Not covered:** a post that comes due while DCC
itself is stopped (stop the engine first if that matters), a post whose hand-over has an unknown outcome (`pending` with no engine
id; "Check with the engine" finds it, and the next sweep then recalls it), and a company that is not active (the sweeps skip it).

**Practice.** The fake engine has no list: it reaches no network. With the real engine, the practice channels
(`DCC_ENGINE_PRACTICE_CHANNELS`) and the engine's practice network (`DCC_ENGINE_PRACTICE_NETWORK_PLATFORM`) are always allowed,
because nothing leaves the computer; production refuses both settings. A practice network that counts as LinkedIn never opens the
real LinkedIn: DCC asks the engine which kind of channel it is.

**Adding a network.** On a test computer (never the live server), on a branch of its own:

1. Add the network to `NETWORK_PROOFS` (`portal/contracts/src/proven-networks.ts`) with the results file you are about to write,
   run `npm run build:packages`, and add its name to **that computer's** `DCC_ENGINE_PROVEN_NETWORKS`. Only this branch opens it.
2. Publish, check and take down one small post.
3. Write what happened in that results file. When all three worked, add the line
   `D-40 proof: <network>, <day>: published, checked with the engine and taken down`. `npm test` fails until the line is there. Never write it
   for a run that did not happen; if the run failed, drop the entry.
4. Open the pull request. Once it is merged and deployed, add the name to the server's list and restart DCC.

**Before the button is pressed.** The publish box, the post's page, the calendar and "Ready to publish" name the refusal and keep the button
off. With a practice setting on, only the server can tell a practice account from a real one, so there the server gives the answer.

**The old switch.** `DCC_ENGINE_ALLOW_UNVERIFIED` is no longer read. A server that still has the line starts as if it were not there
and says so in its log and in the preflight.

## Be honest about what "frozen" means

The freeze switch stops publishing **through DCC**, and cancels the posts already scheduled for the frozen company or account (see `round2.md`, "A freeze holds scheduled posts"). It does not, and cannot, stop someone from
posting directly on the network with their own native access - that is outside anything this
platform controls.

## Rules

- Publishing goes through `GovernedEngine` (`portal/engine-client/src/governed.ts`): not frozen, an
  approved version for this exact channel (`ContentApprovalVerifier`, H-04), and not already sent or
  in flight (the idempotency store). Nothing here calls the engine directly.
- The idempotency key is derived from content id + version number + the engine's channel id. A
  repeated publish call for the same version and target **never calls the engine twice** - it
  upserts the same `publications` row rather than creating a second one, whether the repeat is
  sequential (click, see the result, click again) or a genuine race (two near-simultaneous clicks:
  exactly one reaches the engine, the other is refused as already in progress). Asking again never
  changes what is on record either: a `published` or `failed` post stays that, and a `scheduled` one keeps its
  time (409 for another time or for "now": cancel it first).
- **Calling back a scheduled post** follows one rule for Cancel, a freeze and the proven-networks check
  (`scheduled-recall.ts`): only when its time is more than 3 seconds away and the engine says it still waits. The engine
  answers OK to deleting a post that is already public, so that answer alone would let the same version go out
  twice. Otherwise: 409 (it may be out; DCC records what the engine says within a minute), or 502 when the
  engine cannot be read. The record and its key close in one transaction.
- An account must have `engine_channel_id` set (connected by the operational engine) before it can
  be published to; publishing to an unconnected account is a 400, not a confusing downstream error.
- A publish request without an approved decision is refused before the operational engine is called;
  it does not create a publication record or use the publisher as a false approver.
- Freezing is per company (`socialAccountId` omitted) or per account, checked by a **live join** to
  `social_accounts.engine_channel_id` - not a denormalized copy - so a freeze on a specific account
  stays correct even if that account is reconnected under a different channel id later.
- Both freezing and unfreezing are audited (`publishing.frozen` / `publishing.unfrozen`), as is every
  publish outcome (`publication.published` / `publication.failed`) - a still-unresolved outcome
  (engine timeout) is not audited as either, since nothing is actually known yet.

## Permissions

`content.publish` (publish), `publishing.freeze` (freeze/unfreeze/list freezes), `content.read`
(publication history) - all already existed in `contracts/permissions.ts`; no new permission was
added. Only `company_executive`, `company_marketing_manager` and `publisher` hold `content.publish`

- by design, `content_creator` and `content_reviewer` cannot (ASM-03).

## Endpoints

| Method | Path                                       | Permission          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------ | ------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/content-items/:id/publish`           | `content.publish`   | Body: `{socialAccountId}`. 403 if not approved or frozen; 409 if a prior attempt for the same version/target is still in progress or its outcome is unknown (reconciliation needed, never auto-retried); 400 if the account isn't connected to the engine yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| GET    | `/api/publications`                        | `content.read`      | Scoped to the caller's companies/group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/publications/reconcile`              | `content.publish`   | Starts with `in_progress`/`unknown` idempotency keys visible through the caller's company scope, then checks scheduled and unresolved publications. A unique match requires the same channel, normalized approved text, `creationMethod: api`, and a 15-minute window around the attempt (around the **scheduled time** for a publication that has one). A unique match for a key with no publication row creates the `publications` row in the same transaction (H-17). A stuck scheduled publication whose post the engine holds queued becomes `scheduled` (counted in `scheduled`). Ambiguous or missing matches remain blocked in `unresolvedKeys` (an ambiguous one lists `candidateEngineOperationIds`); nothing is sent by reconciliation.                                                                                                                                                                                                                                                                                                      |
| POST   | `/api/publications/stuck-keys/:key/settle` | `content.publish`   | Settles one stuck key by hand (H-17). `:key` is `<contentItemId>:<version>:<channelId>` (URL-encode the colons if your client does not). Body: `{outcome: "published", engineOperationId, reason}` or `{outcome: "not_published", reason}`; the reason is required (1 to 500 characters). 200 `{key, outcome, publication}` with outcome `published`, `scheduled` or `not_published`. 404 for a key that does not exist, is not stuck, or belongs to a company the caller cannot publish for (the same answer, so nothing is revealed); 400 for a bad body or an engine post id the engine does not report (in the key's time window, up to 90 days ahead); 409 for a post that is on another channel, was not created through the API (a suspected bypass: refused so settling can never launder one), is not `published` or `queued`, or already belongs to another publication; 409 for `not_published` while the engine still holds a matching sent or queued post; 409 if someone else settled the key first; 502 if the engine cannot be reached. |
| POST   | `/api/publications/reconcile-bypass`       | `incident.manage`   | Checks recent engine posts without sending or deleting anything, for the companies where the caller holds `incident.manage`. A post whose creation method is not `api`, or an `api` post with no DCC publication (unless its idempotency key is still unsettled and matches it), creates or updates ONE high-severity incident per engine post, with the engine evidence, and notifies `incident.read` holders when it is created. A repeat run with the same evidence changes and audits nothing; an incident a person resolved or closed is left alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| POST   | `/api/publications/:id/cancel`             | `content.publish`   | Cancels a scheduled publication before its time. The record remains as `cancelled`. 409 when its time has come or the engine already sent it, 502 when the engine did not confirm; in both cases nothing is recorded as cancelled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET    | `/api/publishing-freezes`                  | `publishing.freeze` | Scoped to the caller's companies/group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/publishing-freezes`                  | `publishing.freeze` | Body: `{companyId, socialAccountId?, reason?}`. 409 if that exact scope (whole company, or that one account) is already frozen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| DELETE | `/api/publishing-freezes/:id`              | `publishing.freeze` | Unfreezes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Settling a stuck key by hand (H-17)

Reconciliation settles a key only on one clear match. For the rest (`ambiguous_match`, `no_match`) a person who holds `content.publish`
for the key's company decides, with `POST /api/publications/stuck-keys/:key/settle`:

- **`published`** names the engine post that is this publication. The server reads the engine and checks that the post is on the
  key's channel, was created through the API (a post made on the Postiz screen is a bypass and is refused), is `published` or
  `queued`, and is not already another publication's. A `queued` post becomes a `scheduled` publication at the engine's time. If the
  key has no publication row (a crash), the row is created (`requested_by` is the resolver, because nothing else records who
  pressed publish; `approved_by` is the version's approver; the audit event says `recordCreatedFromKey`). The key becomes `done`.
- **`not_published`** declares nothing was sent. It is refused while the engine holds any sent or queued API post with this text on
  this channel, because releasing the key would allow a second send; name that post instead. Otherwise the publication (if any) becomes
  `failed` with the reason, and the key is released so the same version can be published again.
- Either way one audit event (`publication.published`, `publication.scheduled` or `publication.failed`) is written in the same
  transaction as the change, with `manual: true`, the resolver, the time, the reason and the engine evidence (including whether the
  stored text matched the approved text).

The key is resolved to its company through the content item only among the companies where the caller holds `content.publish`, and
that is checked again inside the writing transaction. Nothing here sends a post.

## Data model

`publications` - one row per distinct publish attempt (content item + version + target account),
keyed by `idempotency_key` (unique). `idempotency_keys` - the separate, internal technical store
`GovernedEngine` itself relies on; it has no company column. During reconciliation, the real key
format (`contentItemId:version:channelId`) is resolved to the content item inside `TenantDb`, so
an orphan key is visible only to users with `content.publish` for that company. A settled match
saves the engine operation ID in both the publication and key result; ambiguous or missing matches
stay blocked. `publishing_freezes` - per company or per account.

## Retention of idempotency keys (H-15)

The rows of `idempotency_keys` are kept (small, evidence). A maintenance command, `npm run idempotency:prune -- --older-than-days <N> [--execute]`, can remove `done` keys older than N days (N at least 30, required, no default) that no `pending` or `scheduled` publication waits on; never `in_progress` or `unknown`. Dry run unless `--execute` (`--apply` still works; on production, the mirror or a `*prod*` database it also needs the guard of [DESTRUCTIVE-SCRIPTS](../devops/DESTRUCTIVE-SCRIPTS.md)); an applied run writes one audit event (counts, cutoff, digest). Nothing runs it automatically. A removed `done` key no longer guards against publishing the same version to the same channel again: read [IDEMPOTENCY-RETENTION](../devops/IDEMPOTENCY-RETENTION.md) before using it.

## Not built yet

- Calling the real engine "verified": it runs on the development computer and the mirror (`ENGINE_PROVIDER=postiz`) and is proven on Bluesky only; DCC refuses the networks that are not on its list (above).
- Proven on Bluesky (2026-12-14): how Postiz stores a plain text post and reports its publication. Still only against the fake or practice engine: how each other network stores the text and reports a scheduled time.
- A scheduled reconciliation job is not part of the pilot; reconciliation runs on request. Direct
  posts made on a social network are not monitored because the required network read APIs are not
  proven yet.
