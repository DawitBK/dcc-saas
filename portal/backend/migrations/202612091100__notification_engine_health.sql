-- Premortem PM-03 / PM-13 (2026-12-09): the people who manage accounts are told when the publishing engine stops answering and when it is back.
-- Two more notification events. Additive: every existing value stays allowed.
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
    'engine.down', 'engine.recovered'));
