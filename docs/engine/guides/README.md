# Connect a social network to DCC: the step-by-step guides

**Written 2026-12-01.** One page per network, in the order to do them. Each page says what you need, the exact clicks, what to type where, and how to know it worked. They are written for the person sitting at the machine that runs the engine (for example a laptop).

**Honesty first.** Only **Bluesky** has been run end to end with DCC (a real post and a real picture, 2026-11-30 and 2026-12-01, on a developer PC). The other pages are written from each network's own developer documentation (read on 2026-12-01) and from the engine's code. Networks change their developer sites often: where a button is named differently, follow the goal of the step, then **correct the page** and note the date, so the next person is not misled. Nothing on these pages is marked "verified" until someone has done it on the real network.

## The same four steps for every network

1. **Register a developer app** with the network (Bluesky needs none). The network gives it two values: an id and a secret. Where it asks for a redirect (callback) address, give exactly the one shown by `node scripts/engine/engine-apps.mjs status` (it is `http://localhost:4007/integrations/social/<network>`).
2. **Give the two values to the engine** without showing them: copy the value, then in PowerShell from the DCC repository `Get-Clipboard | node scripts/engine/engine-apps.mjs set NAME`, then clear the clipboard. Restart the engine: `docker compose -f compose.postiz.yml --env-file postiz.env up -d`. `node scripts/engine/engine-apps.mjs status` must say READY for the network.
3. **Connect the account** in the engine: open `http://localhost:4007` **on the engine's own computer**, sign in as the engine administrator, choose the right organisation in the top bar (DCC only sees the organisation that owns its API key), Add Channel, choose the network, press allow as the person who administers the account.
4. **Link it in DCC:** Social accounts, register the company's account (company, brand, network, handle, owner), open it, "Link to the engine", choose the channel. Then write a post, send it for review, approve it with a second person, publish.

## What each network costs, needs and allows

"Today" is what DCC does with that network now (from `portal/contracts/src/networks.ts`, the one registry the screens and the server both use).

| Order | Network                                               | Developer app                       | Review or cost before it works for the Group                                                                                                                                                                 | DCC can do today                                                                                                       | Guide                        |
| ----- | ----------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1     | **Bluesky**                                           | none: a handle and an app password  | none                                                                                                                                                                                                         | text (300), up to 4 pictures or one video (the account's e-mail must be verified for video)                            | [bluesky.md](bluesky.md)     |
| 2     | **Facebook** (Page)                                   | Meta app, type Business             | none in Development mode for people who have a role on the app; Meta's review only when people without a role connect                                                                                        | text, pictures, one video, link; read and answer comments, hide, delete, block, take a post down; Messenger; analytics | [facebook.md](facebook.md)   |
| 3     | **Instagram** (professional account linked to a Page) | the same Meta app                   | the same                                                                                                                                                                                                     | pictures, video, carousel, story/reel; comments, hide, delete; messages; analytics                                     | [instagram.md](instagram.md) |
| 4     | **LinkedIn**                                          | LinkedIn app tied to a Company Page | personal profile: self-serve. **Company Page: LinkedIn's review of the Community Management API product** (days to weeks; a refused app cannot be resubmitted: a new app is needed)                          | text, pictures, one PDF, carousel; comments, delete, take down; analytics                                              | [linkedin.md](linkedin.md)   |
| 5     | **YouTube**                                           | Google Cloud project, OAuth client  | uploads are no longer forced private (Google, 2 Nov 2026); Google's audit is only for extra quota                                                                                                            | one video with title and visibility; comments, hide, delete, block, remove; analytics                                  | [youtube.md](youtube.md)     |
| 6     | **X**                                                 | X developer app                     | **pay per use**: credits bought in the developer console; the prices are X's own and are listed in x.md                                                                                                      | text (280), 4 pictures or one video; comments, hide, block, remove; messages                                           | [x.md](x.md)                 |
| later | **TikTok**                                            | TikTok developer app                | posts from an unaudited app are private until TikTok's audit (tiktok.md has how an owner can make them public); pictures need a public https address on a verified domain, videos are uploaded by the engine | video or pictures with the TikTok settings; no comments yet                                                            | [tiktok.md](tiktok.md)       |
| later | **Telegram**                                          | none: a bot made with @BotFather    | none                                                                                                                                                                                                         | text, pictures, video, audio and documents to a channel                                                                | [telegram.md](telegram.md)   |

Also known to DCC and the engine, with no guide yet: Threads, Mastodon, Pinterest, Discord. Adding one is one registry entry (see [DEVELOPER-APPS-PLUG-IN.md](../DEVELOPER-APPS-PLUG-IN.md), "Another network later").

## Which files a network takes

Pictures and videos: every network above. Audio files: Telegram, Discord, Mastodon (one). Documents (PDF, Word, Excel, PowerPoint): Telegram and Discord; LinkedIn takes one PDF. DCC tells the writer, per account, before anything is sent. **Facebook, Instagram and Threads download the file from a public web address, and TikTok does so for pictures (the engine uploads TikTok videos itself)**, so with the engine on a laptop they need public media storage first. For the first demo use Bluesky, X, LinkedIn and YouTube.

## The Group's accounts

Which company has which account, and what is still missing before it can be connected: ACCOUNT-SETUP-BY-COMPANY.md.

## Where the older research is

[docs/integrations/](../../integrations/README.md) holds the longer notes on each network's permissions and review process (task W-04). These guides are the short, click-by-click version; the notes are the reasons.
