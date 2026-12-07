# Facebook Pages (Meta)

**Status: written from Meta's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes, permission names and the review process are in [../../integrations/facebook.md](../../integrations/facebook.md).
What DCC does with a Facebook **Page** (never a personal profile): text, link, up to 10 pictures or one video; schedule; read and answer comments; hide, delete and block; take a post down; Messenger messages; analytics.

## You need

- A **Facebook Page** of the Group's company (the real one, or a small test Page first).
- A Facebook account that is an **administrator of that Page** (or has the full tasks: create content, manage, moderate, messaging, analyze).
- A **Meta developer account** for the same person (developers.facebook.com, sign in with that Facebook account and accept the developer terms).
- Ideally a **Meta business portfolio** (business.facebook.com) that owns the Page; the app is connected to it.
- The engine, running, with its administrator signed in.

## Why it can work without Meta's review (and when it cannot)

Meta lets an app in **Development mode** use any permission for **people who have a role on the app** (Administrator, Developer, Tester). Review ("Advanced Access", sometimes Business Verification) is needed only when **people without a role** will connect. DCC connects only the Group's own Pages, by the engine administrator, so: **give every person who will connect a Page a role on the app**, and keep the app in Development mode. This is Meta's documented behaviour and the reason the first demo needs no review; if Meta refuses at some step, note the message on this page and see the review path in the research notes.

## Steps

1. **Create the app.** developers.facebook.com, My Apps, Create App. Name it `DCC (Example Corp)`. When asked for the use case choose **Other**, then the app type **Business**. Connect it to the business portfolio if you have one.
2. **Add Facebook Login.** In the app, add the product **Facebook Login for Business** (or "Facebook Login"). In its settings, **Valid OAuth Redirect URIs**: add exactly `http://localhost:4007/integrations/social/facebook` (and, when you do Instagram, `.../instagram`). Save.
3. **Get the app's two values.** App settings, Basic: **App ID** and **App secret** (press Show). Do not paste them into a chat.
4. **Roles.** App roles, Roles: add every person who will connect a Page (Administrator or Developer); they accept the invitation on Facebook.
5. **Give the values to the engine** (never typed in a file by hand): copy the App ID, then `Get-Clipboard | node scripts/engine/engine-apps.mjs set FACEBOOK_APP_ID`; copy the App secret, then the same for `FACEBOOK_APP_SECRET`; clear the clipboard. Restart the engine: `docker compose -f compose.postiz.yml --env-file postiz.env up -d`. `node scripts/engine/engine-apps.mjs status` must say READY for Facebook pages.
6. **Connect the Page.** On the engine's computer open `http://localhost:4007`, sign in, choose DCC's organisation in the top bar, Add Channel, Facebook. Facebook asks to allow the app: **tick the Page(s)** you want and allow every permission it lists (posts, engagement, insights, pages list, business). The Page appears as a channel.
7. **Link in DCC.** Social accounts, Register account (company, Facebook, the Page's name, its address, owner = a person who is not the platform owner), open it, Link to the engine, choose the Page.
8. **First post.** Create content, the account, a short text; send for review; a second person approves; publish. For a picture or video see "Files" below.
9. **Comments.** Comment on the post from another account; in DCC open Unified inbox and the comment is there (the engine reads it from the network on request); reply, hide or delete from DCC and check on the Page.

## Files

Facebook fetches pictures and videos **from a public web address**. With the engine on a laptop the files are not public, so **text and link posts work, pictures and video need public media storage first**.

## When it does not work

| What you see                                             | Likely cause                                                                            | Fix                                                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| "URL blocked" or "redirect_uri mismatch" when allowing   | The redirect address in step 2 is not exactly the one the engine sent                   | In the engine, open the network; the address bar of the error page shows the `redirect_uri` it sent; paste that |
| The Page is not offered in the list of Pages             | The person is not an administrator of the Page, or has no role on the app               | Make them Page administrator; give them an app role                                                             |
| "missing client_id"                                      | `FACEBOOK_APP_ID` is not set or the engine was not restarted                            | Steps 5 and `status`                                                                                            |
| Allowing works but posting fails with a permission error | A permission was unticked, or the app is not in Development mode with the person's role | Remove the channel and connect again, allowing everything                                                       |
| Posts with a picture fail                                | The engine's files are not public                                                       | Public media storage                                                                                            |

## Cost and time

No fee. The first connection takes about an hour if the Page and the roles are ready. Business Verification and App Review, if ever needed, take days to weeks and need company documents (tell the owner first).
