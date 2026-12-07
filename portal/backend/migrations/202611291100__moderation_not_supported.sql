-- A network can offer no way to hide, delete or block (X cannot delete a reply, LinkedIn cannot hide, TikTok offers nothing).
-- That is its own recorded outcome, with the network's plain reason in outcome_detail, not a failure and not "recorded only".
alter table inbox_moderation_actions drop constraint inbox_moderation_actions_outcome_check;
alter table inbox_moderation_actions
  add constraint inbox_moderation_actions_outcome_check
  check (outcome in ('done', 'recorded_only', 'failed', 'not_supported'));
