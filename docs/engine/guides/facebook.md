# Facebook Pages (Meta)

**Status: written from Meta's documentation (read 2026-12-01, rechecked and corrected 2026-12-11) and the engine's code. Not yet run on the real network.** The longer notes, permission names and the review process are in [../../integrations/facebook.md](../../integrations/facebook.md).
What DCC does with a Facebook **Page** (never a personal profile): text, link, up to 10 pictures or one video; schedule; read and answer comments; hide, delete and block; take a post down; Messenger messages; analytics.

## You need

- A **Facebook Page** of the Group's company (the real one, or a small test Page first).
- A Facebook account that is an **administrator of that Page** (or has the full tasks: create content, manage, moderate, messaging, analyze).
- A **Meta developer account** for the same person (developers.facebook.com, sign in with that Facebook account and accept the developer terms).
- Ideally a **Meta business portfolio** (business.facebook.com) that owns the Page; the app is connected to it.
- The engine, running, with its administrator signed in.

## Why it can work without Meta's review (and when it cannot)

Meta gives every app **Standard Access** to the permissions of its type without review. Standard Access works only for **people who have a role on the app** (Administrator, Developer, Tester). **Advanced Access** (App Review, and Business Verification) is needed only when **people without a role** will connect. DCC connects only the Group's own Pages, by the engine administrator, so: **give every person who will connect a Page a role on the app**. This is Meta's documented behaviour and the reason the first demo needs no review; if Meta refuses at some step, note the message on this page and see the review path in the research notes.

**Development mode and Live mode:** Meta's page on app types says **Business apps do not have app modes**: for them only the access level counts, so you will not find a Development/Live switch on a Business app. (Older Meta pages and Consumer apps still speak of "Development mode": it means the same thing, Standard Access for role users only.) Meta's Pages API overview adds that in Live mode every Page permission needs App Review before people without a role can use it.

## Steps

1. **Create the app.** developers.facebook.com, My Apps, Create App. Enter the name `DCC (Example Corp)` and a contact e-mail, Next. On the use-case screen either choose the Pages use case **Manage everything on your Page** (it adds `business_management`, `pages_show_list` and `public_profile`, and `pages_manage_engagement` by default; you add the other Page permissions the engine asks for, listed in step 6), or scroll down and choose **Other**, Next, then the type **Business** (the choices are Business and Consumer; the type cannot be changed later). Then connect the app to the business portfolio if you have one, or choose "I don't want to connect a business portfolio yet". Go to dashboard. Meta does not let you remove a use case afterwards.
2. **Add Facebook Login.** Meta says new Business apps use **Facebook Login for Business** (apps made with a supporting use case have it already; otherwise add it as a product). Open it, Settings, **Client OAuth Settings**, **Valid OAuth Redirect URIs**: add exactly `http://localhost:4007/integrations/social/facebook` (and, when you do Instagram, `.../instagram`). Save. Meta's pages name this place both "Facebook Login, Settings" and "Facebook Login for Business, Settings": use whichever your dashboard shows. (Facebook Login for Business also has **Configurations**, each with a Configuration ID, and Meta recommends logging in with it instead of a permission list. The engine sends a permission list; whether Meta accepts that on every new Business app is **not confirmed**: if the login dialog refuses it, create a configuration with the permissions of step 6 and tell the owner.)
3. **Get the app's two values.** App settings, Basic: **App ID** and **App secret** (the secret is hidden until you reveal it). Do not paste them into a chat.
4. **Roles.** Add every person who will connect a Page as Administrator or Developer (Tester can also be invited), in the app's **Roles** section of the dashboard. If the app is connected to a business portfolio, Meta says roles are managed in **Business Manager** (Business settings) instead. Administrator, Developer and Analytics User invitations go to people who have a Meta developer account.
5. **Give the values to the engine** (never typed in a file by hand): copy the App ID, then `Get-Clipboard | node scripts/engine/engine-apps.mjs set FACEBOOK_APP_ID`; copy the App secret, then the same for `FACEBOOK_APP_SECRET`; clear the clipboard. Restart the engine: `docker compose -f compose.postiz.yml --env-file postiz.env up -d`. `node scripts/engine/engine-apps.mjs status` must say READY for Facebook pages.
6. **Connect the Page.** On the engine's computer open `http://localhost:4007`, sign in, choose DCC's organisation in the top bar, Add Channel, Facebook. Facebook asks to allow the app: **tick the Page(s)** you want and allow every permission it lists (posts, engagement, insights, pages list, business). The engine asks for `pages_show_list`, `business_management`, `pages_manage_posts`, `pages_manage_engagement`, `pages_read_engagement` and `read_insights`. Meta's Pages API page also lists `pages_read_user_engagement` for publishing and for comments, and `publish_video` for video, which the engine does not ask for: if a video or a comment call is refused for a permission, this is the first thing to check. The person also needs the Page tasks `CREATE_CONTENT`, `MANAGE` and `MODERATE` on that Page (an administrator has them all). The Page appears as a channel.
7. **Link in DCC.** Social accounts, Register account (company, Facebook, the Page's name, its address, owner = a person who is not the platform owner), open it, Link to the engine, choose the Page.
8. **First post.** Create content, the account, a short text; send for review; a second person approves; publish. For a picture or video see "Files" below.
9. **Comments.** Comment on the post from another account; in DCC open Unified inbox and the comment is there (the engine reads it from the network on request); reply, hide or delete from DCC and check on the Page.

## Files

Facebook fetches pictures and videos **from a public web address**. With the engine on a laptop the files are not public, so **text and link posts work, pictures and video need public media storage first**.

## When it does not work

| What you see                                             | Likely cause                                                                                                                           | Fix                                                                                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| "URL blocked" or "redirect_uri mismatch" when allowing   | The redirect address in step 2 is not exactly the one the engine sent                                                                  | In the engine, open the network; the address bar of the error page shows the `redirect_uri` it sent; paste that |
| The Page is not offered in the list of Pages             | The person is not an administrator of the Page, or has no role on the app                                                              | Make them Page administrator; give them an app role                                                             |
| "missing client_id"                                      | `FACEBOOK_APP_ID` is not set or the engine was not restarted                                                                           | Steps 5 and `status`                                                                                            |
| Allowing works but posting fails with a permission error | A permission was unticked, or the person has no role on the app (so only Standard Access applies and the app is not approved for them) | Remove the channel and connect again, allowing everything; check the person's role                              |
| Posts with a picture fail                                | The engine's files are not public                                                                                                      | Public media storage                                                                                            |

## Cost and time

No fee. The first connection takes about an hour if the Page and the roles are ready. Business Verification and App Review, if ever needed, need company documents (tell the owner first); only a person with the Admin role in the business can complete Business Verification, and Meta gives no fixed time for either (the "days to weeks" earlier on this page was an estimate, not Meta's figure).

Scheduling: Meta's Pages API accepts a scheduled time between 10 minutes and 30 days after the request.

**Checked 2026-12-11 against Meta's documentation, not on the real network:** Pages API overview and posts, https://developers.facebook.com/docs/pages-api/overview and https://developers.facebook.com/docs/pages-api/posts; app types, https://developers.facebook.com/docs/development/create-an-app/app-dashboard/app-types and https://developers.facebook.com/documentation/development/create-an-app/other-app-types; access levels, https://developers.facebook.com/docs/graph-api/overview/access-levels; app roles, https://developers.facebook.com/docs/development/build-and-test/app-roles; Facebook Login for Business, https://developers.facebook.com/docs/facebook-login/facebook-login-for-business; redirect URIs, https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow; business verification, https://developers.facebook.com/docs/development/release/business-verification.
**Not confirmed from an official page:** the exact dashboard place and wording of the App secret reveal; "up to 10 pictures" per post and any video size limit (Meta's posts page states neither); the permissions for hide, delete and block of comments.
