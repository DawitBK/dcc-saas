-- Premortem PM-01: people are told OUTSIDE the app that something waits for
-- them. Until now a notification was a row in `notifications` and a bell: an approver who did not have DCC open was never told,
-- and an unanswered request is how people end up posting natively. Additive only.
--
--   notification_mail   the OUTBOX of e-mails that mirror a notification: one row per person per notification, written in the
--                       SAME transaction as the notification (so a rolled-back action sends nothing), sent by the sweep job
--                       `notification-mail`, five attempts with back-off, never twice. It holds no address and no secret:
--                       the address is read from the person's account at send time, and the message is the notification's own
--                       short summary plus a link. Same shape and the same row-level rule as `alert_deliveries`.

create table notification_mail (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references companies(id),
  notification_id    uuid not null references notifications(id),
  recipient_user_id  uuid not null references users(id),
  event_type         text not null,
  subject            text not null check (length(subject) between 1 and 300),
  body               text not null check (length(body) between 1 and 4000),
  status             text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts           int not null default 0 check (attempts between 0 and 5),
  last_error         text check (last_error is null or length(last_error) <= 300),
  next_attempt_at    timestamptz not null default now(),
  sent_at            timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (notification_id)
);
create index notification_mail_due_idx on notification_mail (company_id, next_attempt_at) where status = 'pending';
create index notification_mail_company_idx on notification_mail (company_id, created_at desc);

alter table notification_mail enable row level security;

create policy notification_mail_select on notification_mail for select using (app_company_allowed(company_id));
create policy notification_mail_insert on notification_mail for insert with check (app_company_allowed(company_id));
create policy notification_mail_update on notification_mail for update
  using (app_company_allowed(company_id)) with check (app_company_allowed(company_id));

-- No DELETE: a mail and its outcome stay on record, like an alert delivery.
grant select, insert, update on notification_mail to dcc_app;
