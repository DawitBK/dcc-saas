# Instagram (a professional account linked to a Facebook Page)

**Status: written from Meta's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** Do [facebook.md](facebook.md) first: it creates the Meta app and the roles that Instagram uses too. The longer notes are in [../../integrations/instagram.md](../../integrations/instagram.md).
What DCC does: pictures, a video, a carousel, a story or a reel (the post type is a required choice in the composer); read and answer comments, hide and delete; messages; analytics. It cannot block a person or take a post down from DCC.

## You need

- An **Instagram professional account** (Business or Creator, not Personal). Change it in the Instagram app: Settings, Account type and tools, Switch to professional account.
- That account **linked to a Facebook Page** the Group controls (Instagram app: Settings, Account, Sharing to other apps / Linked accounts; or Page settings, Linked accounts).
- Everything from the Facebook guide: the Meta app, the roles, `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` set in the engine.

## Steps

1. **Add the Instagram redirect** to the same app's Facebook Login settings: `http://localhost:4007/integrations/social/instagram` next to the Facebook one. Save. (The engine's "Instagram (through a Facebook page)" uses the same two values as Facebook, so `status` already says READY once Facebook is set.)
2. **Connect.** At the engine's computer, `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, **Instagram (Facebook Business)**. Allow, and choose the Page and the Instagram account linked to it.
3. **Link in DCC**: Social accounts, Register account, network Instagram, the handle without `@`, open it, Link to the engine, choose the channel.
4. **First post.** Instagram needs a picture or a video in every post (DCC says so before you send). Choose the post type in the composer ("A normal post", "A story"). Send for review, a second person approves, publish.
5. **Comments** appear in the Unified inbox; reply, hide or delete from DCC.

## Files

Instagram fetches the picture or video **from a public web address**, and refuses a post without one. With the engine on a laptop, Instagram **needs public media storage** before the first post can work. This is the main reason Instagram is third in the order, after Facebook text posts have proven the Meta app.

## When it does not work

| What you see                                | Likely cause                                                  | Fix                                                        |
| ------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------- |
| No Instagram account is offered             | The account is Personal, or not linked to the Page you ticked | Switch to professional; link it to the Page; connect again |
| "The media could not be fetched" or similar | The file's address is not public                              | Public media storage                                       |
| The Page works but Instagram does not       | The Instagram redirect is missing in Facebook Login settings  | Step 1                                                     |

## Cost and time

No fee. About 30 minutes once the Facebook guide is done and the account is professional and linked.
