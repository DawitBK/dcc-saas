-- Owner decision 2026-12-03 (final): the platform owner is omnipotent. Two rules that stop one person being both sides of a check lived in the database
-- itself, so the application could not let the owner through:
--   inbox_ack_settings: the person who approves an acknowledgement text can never be the one who wrote it (a CHECK);
--   freeze_lift_confirmations: one live confirmation per person per freeze (a unique index).
-- Each is replaced by a trigger that enforces exactly the same rule for everybody EXCEPT the platform owner. The owner is known to the database the way
-- it already knows them for the audit trail: the transaction setting `app.platform_owner`, set by TenantDb from the server-resolved access, never from
-- the request. Nothing is weakened for anyone else, and the error codes stay what they were (check_violation and unique_violation).

-- 1. The acknowledgement text ------------------------------------------------------------------------------------------------------------------
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'inbox_ack_settings'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%approved_by <> set_by%'
  loop
    execute format('alter table inbox_ack_settings drop constraint %I', c);
  end loop;
end $$;

create function inbox_ack_settings_guard() returns trigger
language plpgsql as $$
begin
  if new.approved_by is not null
     and new.approved_by = new.set_by
     and coalesce(current_setting('app.platform_owner', true), 'false') <> 'true' then
    raise exception 'The person who wrote the acknowledgement cannot approve it.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger inbox_ack_settings_guard
  before insert or update on inbox_ack_settings
  for each row execute function inbox_ack_settings_guard();

-- 2. The two confirmations that lift a two-person freeze ---------------------------------------------------------------------------------------
drop index if exists freeze_lift_confirmations_person;

create function freeze_lift_confirmations_guard() returns trigger
language plpgsql as $$
begin
  if new.withdrawn_at is null
     and coalesce(current_setting('app.platform_owner', true), 'false') <> 'true'
     and exists (
       select 1 from freeze_lift_confirmations c
       where c.freeze_id = new.freeze_id and c.confirmed_by = new.confirmed_by
         and c.withdrawn_at is null and c.id is distinct from new.id
     ) then
    raise exception 'That confirmation was already given.' using errcode = '23505';
  end if;
  return new;
end $$;

create trigger freeze_lift_confirmations_guard
  before insert or update on freeze_lift_confirmations
  for each row execute function freeze_lift_confirmations_guard();
