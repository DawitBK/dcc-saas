-- Audio files and documents can be attached to a post, for the networks that take them (LinkedIn: PDF; Telegram, Discord: audio and documents;
-- Mastodon: audio). The kind of a media file is one of four. The contracts (MEDIA_KINDS), the server (media service) and this check agree.
alter table content_media drop constraint content_media_kind_check;
alter table content_media
  add constraint content_media_kind_check check (kind in ('image', 'video', 'audio', 'document'));
