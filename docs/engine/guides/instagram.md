# Instagram (a professional account linked to a Facebook Page)

**Status: written from Meta's documentation (read 2026-12-01, rechecked and corrected 2026-12-11) and the engine's code. Not yet run on the real network.** Do [facebook.md](facebook.md) first: it creates the Meta app and the roles that Instagram uses too. The longer notes are in [../../integrations/instagram.md](../../integrations/instagram.md).
What DCC does: pictures, a video, a carousel, a story or a reel (the post type is a required choice in the composer); read and answer comments, hide and delete; messages; analytics. It cannot block a person or take a post down from DCC.

## You need

- An **Instagram professional account** (Business or Creator, not Personal; Meta's API does not serve personal accounts). Change it in the Instagram app: Settings, Account type and tools, Switch to professional account, choose a category, then Creator or Business.
- That account **linked to a Facebook Page** the Group controls (Instagram app: Edit profile, then **Page** under Public business information, then connect an existing Page; if the Page is not in the list, the person has no Facebook access to it. One Page can be connected to a business account). The person who connects it in the engine must be able to do the Page tasks for what they grant: Content (`PROFILE_PLUS_CREATE_CONTENT`) for publishing, Community Activity (`PROFILE_PLUS_MODERATE`) for comments, Insights for analytics, Messages for messages; an administrator of the Page has them all.
- If the Page asks for **Page Publishing Authorization**, complete it first: Meta says publishing to an account linked to such a Page is impossible until it is done, and an app cannot tell beforehand whether a Page needs it.
- Everything from the Facebook guide: the Meta app, the roles, `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` set in the engine.

Which way DCC connects: through Facebook Login (the Page route). Meta also offers "Instagram API with Instagram Login", which needs no Page; the engine has it as a separate provider (`instagram-standalone`) and this guide does not use it.

## Steps

1. **Add the Instagram redirect** to the same app's Facebook Login settings (Facebook Login for Business or Facebook Login, Settings, Client OAuth Settings, Valid OAuth Redirect URIs, as in the Facebook guide): `http://localhost:4007/integrations/social/instagram` next to the Facebook one. Save. (The engine's "Instagram (through a Facebook page)" uses the same two values as Facebook, so `status` already says READY once Facebook is set.)
2. **Connect.** At the engine's computer, `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, **Instagram (Facebook Business)**. Allow, and choose the Page and the Instagram account linked to it. The engine asks for `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement` and `business_management`. It does **not** ask for `instagram_manage_messages`, so Instagram messages will not work until that permission is added in the engine (Meta lists `business_management` as a dependency of it).
3. **Link in DCC**: Social accounts, Register account, network Instagram, the handle without `@`, open it, Link to the engine, choose the channel.
4. **First post.** Instagram needs a picture or a video in every post (DCC says so before you send). Choose the post type in the composer ("A normal post", "A story"). Send for review, a second person approves, publish.
5. **Comments** appear in the Unified inbox; reply, hide or delete from DCC.

## Files

Instagram fetches the picture or video **from a public web address**, and refuses a post without one. With the engine on a laptop, Instagram **needs public media storage** before the first post can work. This is the main reason Instagram is third in the order, after Facebook text posts have proven the Meta app.

What Meta says about the files (content publishing page): images must be **JPEG** (MPO and JPS variants are not supported); a carousel holds up to **20** pictures or videos and crops all pictures to the first one's shape (square by default); reels and stories are separate post types; shopping tags and filters are not supported. An account may publish **100** API posts in 24 hours (a carousel counts as one), but the same page says **50** in its carousel section and does not reconcile the two: treat 50 as the safe figure.

## When it does not work

| What you see                                | Likely cause                                                  | Fix                                                        |
| ------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------- |
| No Instagram account is offered             | The account is Personal, or not linked to the Page you ticked | Switch to professional; link it to the Page; connect again |
| "The media could not be fetched" or similar | The file's address is not public                              | Public media storage                                       |
| The Page works but Instagram does not       | The Instagram redirect is missing in Facebook Login settings  | Step 1                                                     |

## Cost and time

No fee. About 30 minutes once the Facebook guide is done and the account is professional and linked.

Review: Standard Access (people with a role on the app) needs no App Review. Advanced Access, for people without a role, needs App Review **and** Business Verification. Meta also says an app its reviewers cannot test (for example one behind a private network, like this engine) can be approved only for `instagram_basic` and `instagram_manage_comments`, so keep everyone who connects inside the app's roles.

**Checked 2026-12-11 against Meta's documentation, not on the real network:** Instagram Platform overview, https://developers.facebook.com/docs/instagram-platform/overview ; content publishing, https://developers.facebook.com/docs/instagram-platform/content-publishing ; access levels, https://developers.facebook.com/docs/graph-api/overview/access-levels ; Instagram Help Center results for the Instagram app menus (read as search summaries only).
**Not confirmed from an official page:** the exact Instagram app menu wording (the Help Center pages returned only titles to the checker); the claim that DCC "cannot block a person or take a post down" (an engine matter, not Meta's); whether Instagram "messages" work end to end.
