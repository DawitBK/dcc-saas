# Notifications: in-app inbox, and e-mail for the events people must act on

Owner: Harper. Who is notified for each event is the model below (a broadcast to the holders of the
relevant permission or role). Since 2026-12-09 (premortem PM-01) the events people must act on are
**also sent by e-mail**, see "E-mail" at the end of this page.

## What is built

A notification is one row per `(recipient, event)`, with a
personal read/unread flag. There is no "assignee" concept yet, so recipients are a **broadcast**:
everyone who held the relevant permission in the company at the moment the event happened (the same
model the placeholder approval rule already uses, see `docs/api/content.md`). The actor who caused the
event is never notified about their own action.

| Event               | Who is notified                                                                        | Raised from                         |
| ------------------- | -------------------------------------------------------------------------------------- | ----------------------------------- |
| `content.submitted` | Everyone holding `content.review` in the company (not the submitter)                   | `ApprovalsService.submit`           |
| `content.approved`  | The content item's creator only                                                        | `ApprovalsService.decide` (approve) |
| `content.rejected`  | The content item's creator only                                                        | `ApprovalsService.decide` (reject)  |
| `content.reviewed`  | The content item's creator and whoever sent the request for review (not the commenter) | `ApprovalsService.decide` (comment) |
| `publishing.frozen` | Everyone holding `content.publish` in the company (not whoever froze it)               | `FreezeService.freeze`              |
| `publication.held`  | Everyone holding `content.publish` in the company                                      | `ProvenNetworksService` (a sweep)   |
| `incident.opened`   | Everyone holding `incident.read` in the company (not whoever opened it)                | `IncidentsService.create`           |
| `inbox.assigned`    | The one person a message was assigned to (never the assigner; not on a repeat)         | `InboxService.assign`               |

A plain `review` (comment-only) is not a decision, but it does tell the people who wrote the post (`content.reviewed`, added 2026-12-02 after round 1 test finding 3): work that comes back to its creator must not come back silently. A comment never changes the status of the request.

## Endpoints

| Method | Path                              | Permission | Notes                                                                     |
| ------ | --------------------------------- | ---------- | ------------------------------------------------------------------------- |
| GET    | `/api/notifications`              | none       | Your own inbox only, newest first, max 200. `?unreadOnly=true` to filter. |
| GET    | `/api/notifications/unread-count` | none       | `{ unread }` for the bell badge.                                          |
| POST   | `/api/notifications/read-all`     | none       | Marks all your own unread notifications read; returns `{ marked }`.       |
| POST   | `/api/notifications/:id/read`     | none       | Marks one of your own notifications read. 404 if it is not yours.         |

No permission is required beyond being signed in: this is a personal inbox, not a company-scoped
list. What each person sees is restricted to their own `recipient_user_id` by row-level security, the
same way every other tenant table is restricted to a company - see
`docs/security/TENANCY-AND-RLS.md`.

Response shape: `NotificationDto[]`, each `{ id, companyId, eventType, targetType, targetId, summary,
readAt, createdAt }`. `targetType`/`targetId` point at the thing the notification is about (today
a `content_item`, a `publishing_freeze`, an `incident` or an `inbox_item`), so the frontend can link to it.

## Not built yet

- Email/SMS delivery (proposal FR-16: Teams/SMS escalation for critical alerts) - needs a new
  dependency and Dawit's sign-off either way.
- A named "assignee" recipient for approvals - there is no approver assignment until the real approval routing (A-05)
  exists. (An inbox message already has one: `inbox.assigned` notifies the assignee.)
- Auto-escalation on a stale/overdue approval, or on an incident left open too long.

## E-mail (premortem PM-01, 2026-12-09)

A person who does not have DCC open must still be told that something waits for them, or that their post was
decided; otherwise approvals stall and people post natively. So every notification of the kinds listed in
`MAIL_EVENTS` (`portal/backend/src/modules/notifications/notification-mail.ts`: a post waiting for approval,
reminders and escalations, emergency posts, approved / not approved / commented, a freeze and its lift, scheduled
posts recalled because DCC may no longer publish to their network, inbox
assignments and escalations, reply approvals, removed posts and correction requests) also writes one row in
`notification_mail`, **in the same transaction** as the notification (a rolled-back action sends nothing).

- **Sent by** the sweep job `notification-mail` (every `DCC_SWEEP_SECONDS`, default 60): each due row is claimed before
  it is sent, five attempts with back-off of 1, 2, 4 and 8 minutes, never twice; the last failure is kept on the row
  (`status = 'failed'`, `last_error`, never an address or a password). A failed mail never changes the notification.
- **Content of the mail:** the notification's own short summary (it never carries a post's text), one sentence saying
  what to do, and a link to the right screen at `DCC_WEB_ORIGIN` + `DCC_WEB_BASE_PATH`. The address is read from the
  person's account when the mail is sent; the outbox stores none.
- **Engine health (PM-03/PM-13):** the sweep job `engine-health` asks the engine for its channel list; after `DCC_ENGINE_DOWN_AFTER_SECONDS` (default 300) of silence the holders of `account.manage` get `engine.down` (bell and mail) once, and `engine.recovered` when it answers again. `GET /api/engine/status` carries `health` (`up`, `unreachable`, `down`, `unknown`). The engine's error text is never shown or stored.
- **Account channel lost (PM-14):** the sweep job `engine-channel-watch` compares each linked, non-archived account with the engine's channel list (the one the health probe just read). When the channel is switched off or no longer listed, the account's owner gets `account.channel_lost` (bell and e-mail) with the account named, at most once a week; the time is kept in `social_accounts.channel_lost_notified_at` and cleared when the channel is fine again. A silent engine produces no account notices.
- **Not mailed:** incident events (they alert through the alert channels of `docs/api/incidents.md`) and
  `alert.delivery_failed` (it would only repeat a failed mail).
- **Switches:** the mail server is the same `DCC_SMTP_*` set as the incident alerts. With no mail server set up nothing is
  queued and the Incidents screen shows e-mail as "not set up". `DCC_NOTIFICATION_MAIL=false` switches it off.
- **Who gets it:** exactly the people who get the bell notification (the person who did the action is never told about
  it). A person who is no longer an active member at send time gets nothing and the row says why.
- Tests: `portal/backend/test/notification-mail.e2e.test.ts` (end to end against a fake mail server) and
  `notification-mail-tenant-isolation.test.ts` (another company cannot read or write the outbox).
