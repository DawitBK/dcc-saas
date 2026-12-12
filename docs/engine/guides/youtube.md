# YouTube (Google)

**Status: written from Google's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes are in [../../integrations/youtube.md](../../integrations/youtube.md).
What DCC does: one video (title and visibility are required choices in the composer; tags optional); read comments, hide, delete and block a commenter; take a video down; analytics.

## Two things that decide what you see

1. **Uploads from an unverified project are no longer forced to private (changed 2 November 2026).** Until then, Google restricted every video uploaded with `videos.insert` from an unverified API project created after 28 July 2020 to private viewing. Google's revision history says that restriction was removed, and its upload guide now says: "You don't need an API Compliance Audit to upload public or unlisted videos." If the request names no privacy, the video is **public** (some channels default to private through the creator's own settings). So **choose the visibility yourself**, and for test videos Google advises unlisted or private. The audit is now only needed to get **more quota** than the default (see the table at the end).
2. **A Google OAuth project left in "Testing" gives authorisations (and refresh tokens) that expire 7 days after consent**, so the channel must be connected again every week; Testing also allows at most 100 listed test users. For a longer demo, set the publishing status to "In production" (Google shows an "unverified app" warning to the person who connects; an unverified app can only add 100 new users in its whole life, which is enough for the Group's own channel), or finish Google's verification.

## You need

- A **YouTube channel** (a Brand Account for a company is best) and a Google account that is its owner or manager.
- A Google Cloud project (console.cloud.google.com) owned by a Group account (not a personal one, if you can avoid it).
- The engine, running, with its administrator signed in.

## Steps

1. **Create the project and turn on the API.** console.cloud.google.com, New project `DCC Example Corp`. APIs and Services, Library: enable **YouTube Data API v3** (and **YouTube Analytics API** if you want analytics).
2. **OAuth consent screen.** Google has renamed this area **Google Auth Platform** (menu: Overview, Branding, Audience, Data Access, Clients, Verification Center; the older name "OAuth consent screen" may still appear). Overview, **Get started**: App information (app name `DCC`, user support e-mail), Audience **External**, Contact information (a developer e-mail). **Data Access**: add the scopes `.../auth/youtube.upload`, `.../auth/youtube.force-ssl`, `.../auth/youtube.readonly`. **Audience**: keep the publishing status **Testing** and add the channel owner's Google address as a **test user** (Google's page does not name the exact button; follow the goal of the step). An authorised domain is not needed for a test.
3. **OAuth client.** Google Auth Platform, **Clients** (older console: APIs and Services, Credentials), **Create client**, application type **Web application**, name `DCC engine`. **Authorized redirect URIs:** `http://localhost:4007/integrations/social/youtube` (Google accepts plain `http` for localhost; the address must match exactly or Google answers `redirect_uri_mismatch`). Create. Copy the **Client ID** and the **Client secret** (Google may show the secret only once: copy it now).
4. **Give the values to the engine:** `Get-Clipboard | node scripts/engine/engine-apps.mjs set YOUTUBE_CLIENT_ID`, then `... set YOUTUBE_CLIENT_SECRET`; clear the clipboard; `docker compose -f compose.postiz.yml --env-file postiz.env up -d`; `engine-apps status` says READY.
5. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, YouTube. Sign in as the channel owner (a test user), **choose the channel** (the Brand Account), and allow. (Google warns the app is unverified in Testing: Advanced, continue.)
6. **Link in DCC**, then **first post:** Create content, the YouTube account, **a video** (YouTube needs one; no pictures), a title (2 to 100 characters), the type and visibility (choose private or unlisted for the demo: if no visibility were given, YouTube would make the video public), a short text as the description. Send for review, a second person approves, publish.
7. **Check** in YouTube Studio: the video is there, with the visibility you chose. The publication page in DCC shows Published once the engine has the video's address.

## Files

The video bytes are read by the engine and sent to Google in chunks: it works with the engine on a laptop. Large videos take a long time over a weak connection; the engine retries.

## When it does not work

| What you see                                         | Likely cause                                                                                                                                                                                                              | Fix                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| "Access blocked: app has not completed verification" | The person is not in Test users                                                                                                                                                                                           | Add them                                                                                                        |
| The channel disconnects after a week                 | The project is in Testing (7-day refresh token)                                                                                                                                                                           | Publish the consent screen, or reconnect                                                                        |
| The video is private although public was wanted      | The visibility chosen in DCC, or the channel's own default (Google: some creator settings default to private)                                                                                                             | Choose public in the composer, or change it by hand in Studio                                                   |
| `quotaExceeded`                                      | The project's daily quota (10,000 units a day for all calls except uploads and search; uploads have their own limit of 100 a day, 1 unit each; a comment, hide or delete costs 50 units; resets at midnight Pacific Time) | Wait for the reset, or request more quota with Google's "YouTube API Services - Audit and Quota Extension Form" |

## Cost and time

No fee. About an hour for a first upload. Uploads need no audit; the audit and quota extension is Google's, gives no time (a member of the API team contacts you after the form), and is only needed if the default quota is too small.

Checked 2026-12-11 (read from the pages, not run on the network) against: https://developers.google.com/youtube/v3/revision_history (restriction removed 2 November 2026), https://developers.google.com/youtube/v3/guides/uploading_a_video, https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits, https://developers.google.com/youtube/v3/docs/videos/insert, https://developers.google.com/youtube/v3/determine_quota_cost, https://support.google.com/cloud/answer/15549945 (Testing 7 days, 100 test users, 100-new-user cap), https://support.google.com/cloud/answer/15544987 (Google Auth Platform menus) and https://developers.google.com/identity/protocols/oauth2/web-server (Clients, Create Client, localhost over http). Not confirmed on an official page: the exact button for adding test users, and whether the three scopes used here count as sensitive or restricted (which decides if Google verification is demanded before "In production" works without the warning).
