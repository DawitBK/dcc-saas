# Content: drafting, versions, approvals, and the ApprovalVerifier (H-04, complete)

Owner: Harper. All three parts: create a draft, edit it (every edit makes a new, immutable version),
list, read, version history, submit for review, review (a comment), approve, reject, and
`ContentApprovalVerifier` - the implementation of the interface `GovernedEngine` calls before it
will ever publish anything (`portal/engine-client/src/governed.ts`). H-04 is done, and so is the
wiring of a live `GovernedEngine` (idempotency store, freeze check, the publish endpoint): that is
H-05, described in [publishing.md](publishing.md). Approval policies, categories, the seven-day
validity, the emergency approval and the working-hours clock are in [approval-policy.md](approval-policy.md)
and [round2.md](round2.md). _This page was brought up to date on 2026-12-02 after the round 1 test
review found it still called those parts unbuilt._

## Rules

- **Network settings and a text of its own** (2026-11-29). A create or an edit may carry `networkSettings` (`{ <socialAccountId>: { <setting>: <value> } }`) and `bodyOverrides` (`{ <socialAccountId>: "text" | null }`). What each network accepts is the registry in `portal/contracts/src/networks.ts` (YouTube title, TikTok privacy, Pinterest board ...); an unknown setting, a value it does not allow or a key that is not a target of the post is a 400. A new version keeps the previous version's settings and own text per account unless they are changed (`null` clears an own text). The version answers with `targets: [{ socialAccountId, settings, bodyOverride }]`. **A draft may break a network's limits while it is written; submit and publish refuse it** with a sentence per account naming the account and the network (text too long, media required, too many pictures, a required setting missing). The engine is sent the account's own text and its settings.
- A draft always has a body and **at least one target account** (the social accounts it is meant
  for). Target accounts must belong to the same company as the content item - enforced by a
  composite foreign key, not just application logic.
- Every edit creates a **new version**; nothing already written is ever changed. Omitting
  `targetAccountIds` on an edit keeps the previous version's targets.
- **A new version needs a new approval** (H-04 step 6): editing an item whose status is not
  already `draft` resets it to `draft`. A still-`pending` request against the superseded version
  can still be decided later (it is kept as history), but that decision no longer moves the item's
  current status - the item has already moved on to an undecided version.
- **Nobody who wrote any version of a post can review, approve or reject it** (assumption ASM-13).
  The proposal's process walkthrough says "reviewer cannot be the creator", not only "approver
  cannot be the creator", so the check (`ApprovalsService.assertNotAnyAuthor`) covers every writer
  of every version, on all three decision endpoints, not just approve/reject.
- "Review" is a **comment**, a distinct step from "approve"/"reject" (which are the two symmetric
  terminal outcomes of the same gate - decided with the same `content.approve` permission).
- Another company's content item or approval request answers **404**, never 403 - loaded under
  `TenantDb` (RLS) first. A request that IS visible (e.g. a group-level role's broader RLS reach)
  but not one the caller may act on for that specific company answers 403.
- Writes are audited: `content.drafted`, `content.version_created`, `content.submitted`,
  `content.reviewed`, `content.approved`, `content.rejected`.
- **Two people editing the same post** (round 1 test, 2026-12-02). `PATCH /content-items/:id` may carry
  `expectedVersionId`, the version the editor started from. If it is no longer the newest version, the
  answer is **409** ("Someone else saved a newer version of this post...") and nothing is saved; two
  saves in the same instant keep exactly one. The composer always sends it. Leaving it out is a
  script's choice (no check); versions are immutable, so nothing is ever lost either way.
- **A reviewer's comment notifies the people who wrote the post** (the creator and whoever sent the
  request for review, never the commenter): the notification event is `content.reviewed`
  ([notifications.md](notifications.md)). A comment never changes the status of the request.

## Which approval rule applies (built; the numbers are working defaults)

The rule is data, not code (H-09, H-20): a company has a policy per content category (how many
different approvers, which roles, a time limit counted in office hours), and a post carries a
category; without one the company default applies. A reviewer or manager may move a post in review to
a category that needs at least as many approvals (`POST /content-items/:id/category`, a written reason
of 10 characters or more). An approval is **valid for seven calendar days** from the final approval:
the publish gate refuses it afterwards and a post cannot be scheduled beyond it. One designated senior
person may allow an emergency post alone (flagged, with a second approval afterwards). Details:
[approval-policy.md](approval-policy.md) and [round2.md](round2.md). What is still open is **A-05**,
the _signed_ approval matrix: the numbers in use are the team's working values (version 0.2), not a
signed document (APPROVAL-AND-PUBLISHING-POLICY).

## Permissions

`content.read`, `content.create` (draft/edit), `content.submit`, `content.review`,
`content.approve` - all already existed in `contracts/permissions.ts`; no new permission was added.
Only `content_creator` and `company_marketing_manager` hold `content.create`/`content.submit`;
`content_reviewer`, `company_executive`, `company_marketing_manager` and `group_marketing` hold
`content.review`/`content.approve` (not every role holds both, by design).

## Endpoints

| Method | Path                                 | Permission        | Notes                                                                                                                                                                                                                           |
| ------ | ------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/content-items`                 | `content.read`    | Scoped to the caller's companies/group.                                                                                                                                                                                         |
| GET    | `/api/content-items/:id`             | `content.read`    |                                                                                                                                                                                                                                 |
| GET    | `/api/content-items/:id/versions`    | `content.read`    | Newest first.                                                                                                                                                                                                                   |
| GET    | `/api/content-items/:id/approval`    | `content.read`    | The approval request for the _current_ version, with its decision history, or `null` if none exists yet (e.g. still `draft`, or edited since the last request).                                                                 |
| POST   | `/api/content-items`                 | `content.create`  | Body includes `companyId` - as with the social account registry's create endpoint, there is no existing row yet to load it from, so the company is loaded under RLS and re-checked with `authz.can` before anything is written. |
| PATCH  | `/api/content-items/:id`             | `content.create`  | Creates a new version; never edits an existing one. Resets status to `draft` if it was anything else. `expectedVersionId` (optional): 409 when it is no longer the newest version.                                              |
| POST   | `/api/content-items/:id/submit`      | `content.submit`  | Creates one `approval_requests` row for the current version; 409 if the item is not `draft`/`rejected`, or the version already has a request.                                                                                   |
| GET    | `/api/approval-requests`             | `content.review`  | The reviewers' queue: requests in every company where you may review or approve, oldest first, max 200. `?status=pending` (default), `approved` or `rejected`. Rows carry `contentItemId` so the UI can open the item.          |
| POST   | `/api/approval-requests/:id/review`  | `content.review`  | A comment; does not change the request's status.                                                                                                                                                                                |
| POST   | `/api/approval-requests/:id/approve` | `content.approve` | 409 if the request is not `pending`.                                                                                                                                                                                            |
| POST   | `/api/approval-requests/:id/reject`  | `content.approve` | 409 if the request is not `pending`.                                                                                                                                                                                            |

## Data model

`content_items` (tracks `current_version_id` and lifecycle `status`) → `content_versions`
(immutable) → `content_version_targets`. `approval_requests` (one per version) →
`approval_decisions` (append-only: comments, then the one terminal approve/reject).

## ContentApprovalVerifier (part 3)

`portal/backend/src/modules/content/approval-verifier.ts` implements `ApprovalVerifier` from
`@dcc/engine-client`. Given a `PublishRequest` (content id, approval version number, company,
engine channel id), answers `{ok: true}` only when **all** of:

1. the content item and that exact version number exist in the request's company;
2. that version is still the item's **current** version - an older version approved before a later
   edit never verifies, even though its own `approval_requests` row still says `approved` (H-04 step
   6: a new version needs a new approval);
3. the engine channel id maps to a connected `social_accounts` row in that company, and that account
   is one of the version's approved targets;
4. the version's `approval_requests` row is `approved`.

It runs as a company-scoped **system** check, not a signed-in person - no RLS policy it touches
reads `app.user_id`, so it uses a reserved nil UUID for `TenantDb`'s required context rather than a
real user. It has no controller or HTTP surface; `PublicationsService` injects it into the live
`GovernedEngine` that the publish endpoint (`POST /content-items/:id/publish`) uses.

## Not built yet

- The _signed_ approval matrix (A-05): the numbers in use are working defaults until the Marketing
  team signs.
- Any UI-facing "who may decide this" lookup beyond the raw permission check - not asked for yet.
