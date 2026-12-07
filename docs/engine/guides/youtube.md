# YouTube (Google)

**Status: written from Google's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes are in [../../integrations/youtube.md](../../integrations/youtube.md).
What DCC does: one video (title and visibility are required choices in the composer; tags optional); read comments, hide, delete and block a commenter; take a video down; analytics.

## Two things that decide what you see

1. **Videos uploaded through the API by a project that Google has not verified are private.** Google's documentation says every video uploaded with `videos.insert` from an unverified API project created after 28 July 2020 is restricted to private viewing, until the project passes an **audit** of compliance with the YouTube API Terms of Service (the audit and quota extension form on Google's help site). So the first demo posts **private** videos: they appear in YouTube Studio for the channel's owner, and "it works" can be shown there. Public uploads need the audit.
2. **A Google OAuth project left in "Testing" gives a refresh token that expires after 7 days**, so the channel must be connected again every week. For a longer demo, set the consent screen's status to "In production" (it shows an "unverified app" warning to the person who connects; that is accepted for the Group's own channel), or finish Google's verification.

## You need

- A **YouTube channel** (a Brand Account for a company is best) and a Google account that is its owner or manager.
- A Google Cloud project (console.cloud.google.com) owned by a Group account (not a personal one, if you can avoid it).
- The engine, running, with its administrator signed in.

## Steps

1. **Create the project and turn on the API.** console.cloud.google.com, New project `DCC Example Corp`. APIs and Services, Library: enable **YouTube Data API v3** (and **YouTube Analytics API** if you want analytics).
2. **OAuth consent screen.** APIs and Services, OAuth consent screen: user type **External**, app name `DCC`, support and developer e-mail addresses, authorised domain not needed for a test. Scopes: add `.../auth/youtube.upload`, `.../auth/youtube.force-ssl`, `.../auth/youtube.readonly`. Publishing status **Testing**: add the channel owner's Google address under **Test users**.
3. **OAuth client.** Credentials, Create credentials, OAuth client ID, type **Web application**, name `DCC engine`. **Authorized redirect URIs:** `http://localhost:4007/integrations/social/youtube`. Create. Copy the **Client ID** and the **Client secret**.
4. **Give the values to the engine:** `Get-Clipboard | node scripts/engine/engine-apps.mjs set YOUTUBE_CLIENT_ID`, then `... set YOUTUBE_CLIENT_SECRET`; clear the clipboard; `docker compose -f compose.postiz.yml --env-file postiz.env up -d`; `engine-apps status` says READY.
5. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, YouTube. Sign in as the channel owner (a test user), **choose the channel** (the Brand Account), and allow. (Google warns the app is unverified in Testing: Advanced, continue.)
6. **Link in DCC**, then **first post:** Create content, the YouTube account, **a video** (YouTube needs one; no pictures), a title (2 to 100 characters), the type and visibility (choose private for the demo), a short text as the description. Send for review, a second person approves, publish.
7. **Check** in YouTube Studio: the video is there (private). The publication page in DCC shows Published once the engine has the video's address.

## Files

The video bytes are read by the engine and sent to Google in chunks: it works with the engine on a laptop. Large videos take a long time over a weak connection; the engine retries.

## When it does not work

| What you see                                               | Likely cause                                    | Fix                                                        |
| ---------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| "Access blocked: app has not completed verification"       | The person is not in Test users                 | Add them                                                   |
| The channel disconnects after a week                       | The project is in Testing (7-day refresh token) | Publish the consent screen, or reconnect                   |
| The video is private and cannot be made public through DCC | The unverified-project rule                     | Google's audit; meanwhile make it public by hand in Studio |
| `quotaExceeded`                                            | The project's daily quota                       | Wait a day, or request more in the audit                   |

## Cost and time

No fee. About an hour for a first private upload. The audit is Google's and takes weeks; start it early if public uploads are needed.
