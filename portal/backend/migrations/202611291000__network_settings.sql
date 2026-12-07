-- Per-network post settings and an optional text of its own for one network (platform completion, 2026-11-29).
-- A version's targets are fixed when the version is written, so both columns are written once with the target and never updated:
-- the approval is for exactly this text and these settings, as it is for the pictures.
alter table content_version_targets
  add column settings      jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  add column body_override text  check (body_override is null or char_length(body_override) between 1 and 63206);
