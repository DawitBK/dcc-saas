-- Premortem PM-14 (2026-12-09): the owner of an account is told when the engine channel it publishes through is switched off or gone
-- (a network's access expired, the engine was reset). One more notification event. Additive: every existing value stays allowed.
-- When the owner was last told that this account's channel is lost; null while the channel is fine. Not on `notifications`: a person's
-- notifications are readable only by that person, so the sweep could not see them to avoid telling twice.
alter table social_accounts add column channel_lost_notified_at timestamptz;

alter table notifications drop constraint notifications_event_type_check;
alter table notifications
  add constraint notifications_event_type_check
  check (event_type in (
    'content.submitted', 'content.approved', 'content.rejected', 'content.reviewed',
    'publishing.frozen', 'incident.opened', 'inbox.assigned',
    'inbox.escalated', 'inbox.reply_requested', 'inbox.reply_decided',
    'approval.reminder', 'approval.escalated', 'approval.expired', 'approval.emergency', 'approval.followup_due',
    'incident.freeze_lift_requested', 'incident.freeze_lifted', 'incident.review_due', 'incident.review_overdue',
    'incident.closed',
    'publication.removed', 'publication.correction_requested', 'alert.delivery_failed',
    'engine.down', 'engine.recovered',
    'account.channel_lost'));
