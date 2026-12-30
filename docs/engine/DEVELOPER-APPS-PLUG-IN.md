# Plugging in the developer apps (the one page to follow when they arrive)

**Status: DCC and the engine are built and tested so that nothing else has to be written when the developer apps exist.** A developer app is
the registration of the Group's tool with a social network; the network gives it an id and a secret. This page is what to do with them, for
every network the system knows. Written 2026-11-29. The scopes and review notes come from each network's public developer documentation as
of that date: the networks change them, so read the network's own page when you register.

## The four steps (the same for every network)

1. **Register the app** on the network's developer site (table below), signed in as the Group's account. Give the network the redirect
   address shown by `npm run engine:apps -- status` (it is `<engine public address>/integrations/social/<network>`).
2. **Give the id and secret to the engine**, without printing them:
   `Get-Clipboard | npm run engine:apps -- set X_API_KEY` (PowerShell: copy the value first, then run this; clear the clipboard afterwards) (the value comes from standard input; the name must be one the engine reads). On the server the
   engine's own env file is named by `ENGINE_ENV_FILE`. Then restart the engine:
   `docker compose -f compose.postiz.yml --env-file postiz.env up -d` (from `operational-engine/`).
3. **Check:** `npm run engine:apps -- status` says READY for the network, and **DCC > Publishing engine > Networks** shows "Ready to connect".
4. **Connect the account:** an engine administrator opens the engine's web address, chooses the network and presses allow. The channel appears in
   DCC > Publishing engine > Channels; open the registered account and link it. Write a post, get it approved, publish.
   DCC refuses a network without a recorded proof, so do the first post on a test computer, on a branch, as in
   [publishing](../api/publishing.md), "Adding a network".
   Then prove it: `POSTIZ_VERIFY_CHANNEL_ID=<channel id> npm run verify:live -w @dcc/engine-client` and one small real post, and write the
   result in `operational-engine/CUSTOMIZATIONS.md` (nothing is marked verified before that).
   Only after that pull request is merged and deployed, add the network to the list on the live server and restart DCC.

Nothing else changes: the registry of networks (`portal/contracts/src/networks.ts`), the checks, the composer, the previews, moderation and
removal are already in place. A network DCC does not offer something for says so on the screen, with the network's own reason.

## Per network

| Network (DCC name)      | Register at                                     | Names the engine reads                                               | What to ask for                                                                                                                                                          | Review or limits to know about                                                                                                                            |
| ----------------------- | ----------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facebook (`facebook`)   | developers.facebook.com, app type Business      | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`                             | Page permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement` (comments: hide, delete, reply), `pages_read_user_content` | Meta app review for the permissions, and business verification, before people outside the app team can use it. Development mode works for the app's team. |
| Instagram (`instagram`) | the same Meta app                               | same as Facebook                                                     | `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`                                                                 | A professional account linked to a Facebook page. Instagram offers no way to delete a post through the API: DCC says so and records a removal by hand.    |
| LinkedIn (`linkedin`)   | linkedin.com/developers                         | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`                       | Products: Share on LinkedIn, Sign In with LinkedIn using OpenID Connect (self-serve)                                                                                     | Personal profiles cannot be moderated through the API.                                                                                                    |
| LinkedIn company page   | the same LinkedIn app                           | same                                                                 | Product: **Community Management API** (`w_organization_social`, `r_organization_social`, `rw_organization_admin`)                                                        | LinkedIn reviews this product; it takes days. The Group's pages are Company Pages, so ask early. LinkedIn offers no hide and no block through the API.    |
| YouTube (`youtube`)     | console.cloud.google.com, OAuth client Web      | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`                         | Enable YouTube Data API v3 (and Analytics). Scopes: `youtube.upload`, `youtube.force-ssl`, `youtube.readonly`                                                            | Verify the consent screen with Google before real users; uploads from an unverified project are locked private. Raise the daily quota if needed.          |
| TikTok (`tiktok`)       | developers.tiktok.com                           | `TIKTOK_CLIENT_ID`, `TIKTOK_CLIENT_SECRET`                           | Products: Login Kit, Content Posting API (`video.publish`, `user.info.basic`)                                                                                            | The redirect address must be public **https**. Direct posting needs TikTok's audit; before it, posts are private. TikTok offers no moderation or delete.  |
| X (`x`)                 | developer.x.com, a project and an app           | `X_API_KEY`, `X_API_SECRET`                                          | App permissions **Read and write** (add Direct Messages to read messages)                                                                                                | X bills posting and reading. X lets an account delete only its own posts, not other people's replies (DCC offers hide and block instead).                 |
| Threads (`threads`)     | developers.facebook.com (Threads use case)      | `THREADS_APP_ID`, `THREADS_APP_SECRET`                               | `threads_basic`, `threads_content_publish`                                                                                                                               | Publishing only; DCC does not read or moderate Threads replies yet.                                                                                       |
| Pinterest (`pinterest`) | developers.pinterest.com                        | `PINTEREST_CLIENT_ID`, `PINTEREST_CLIENT_SECRET`                     | `boards:read`, `pins:read`, `pins:write`                                                                                                                                 | Trial access first, then standard access after Pinterest's review. A pin needs a board (a field in the composer) and a picture or video.                  |
| Discord (`discord`)     | discord.com/developers, an application + bot    | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN_ID` | A bot with permission to send messages in the target channel                                                                                                             | The channel id is a field in the composer.                                                                                                                |
| Mastodon (`mastodon`)   | the Mastodon server's Preferences > Development | `MASTODON_CLIENT_ID`, `MASTODON_CLIENT_SECRET`, `MASTODON_URL`       | `write:statuses`, `write:media`, `read:accounts`                                                                                                                         | The text limit is the server's own (500 usual).                                                                                                           |
| Telegram (`telegram`)   | @BotFather in Telegram                          | `TELEGRAM_TOKEN`                                                     | A bot, added to the channel as an administrator                                                                                                                          | No redirect address. A text with a picture is cut at 1024 characters by Telegram.                                                                         |
| Bluesky (`bluesky`)     | none                                            | none                                                                 | The person gives the handle and an **app password** when connecting                                                                                                      | No developer app.                                                                                                                                         |

## What DCC does for each network once it is connected

The authoritative list is `portal/contracts/src/networks.ts` (and the table on **Publishing engine > Networks**, which also shows what the engine
reports for a connected channel). In short:

- **All networks:** schedule, publish through the governed path, per-network settings and a text of its own, checks at submit and at publish.
- **Facebook, Instagram, LinkedIn (company page), YouTube, X:** read and answer comments; hide, delete, block and take a post down where the network allows
  (the engine answers 422 with the network's own reason where it does not, and DCC records that plainly).
- **Others (Threads, Bluesky, Mastodon, Telegram, Pinterest, Discord, TikTok):** publishing; reading and moderating happens in the network until the engine
  gains a reader for it (then change the network's entry in the registry).

## Another network later (platform agnostic)

DCC is not tied to the networks above. To add one that Postiz supports: add its value to `SOCIAL_PLATFORMS` (`portal/contracts/src/platforms.ts`), one entry in
`NETWORKS` (`networks.ts`: limits, media rules, settings, honest features), one line in `PROVIDER_TO_PLATFORM` (`portal/engine-client/src/postiz.ts`), a
label in `portal/frontend/src/lib/labels.ts`, and its names in the engine's `provider-apps.ts` and in `scripts/engine/engine-apps.mjs`. One migration adds the value to the database check (the three layers must agree; test B13 refuses a difference). The generic preview (`simple-preview.tsx`) is used until it deserves its own layout. Run `npm test`: the registry tests refuse an entry
that promises more than its parts can do.

## What cannot be done here, and who does it

Registering the apps, passing each network's review, and pressing "allow" on the Group's real accounts are done by the Group's people on the networks'
own sites; nobody else can do them. Everything before and after them is in the system.
