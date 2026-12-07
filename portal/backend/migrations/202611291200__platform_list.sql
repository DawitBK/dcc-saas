-- The networks DCC knows, written out in the database as in the contracts (SOCIAL_PLATFORMS): the three layers must agree (test B13 checks it).
-- Adding a network later = a new migration like this one, the value in SOCIAL_PLATFORMS, an entry in the registry (networks.ts), the engine mapping and a label.
alter table social_accounts drop constraint if exists social_accounts_platform_check;
alter table social_accounts
  add constraint social_accounts_platform_check
  check (platform in ('facebook', 'instagram', 'linkedin', 'youtube', 'tiktok', 'x',
                      'threads', 'bluesky', 'mastodon', 'telegram', 'pinterest', 'discord'));
