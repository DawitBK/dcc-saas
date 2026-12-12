# X (formerly Twitter)

**Status: written from X's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes are in [../../integrations/x.md](../../integrations/x.md).
What DCC does: text up to 280 characters, up to 4 pictures or one video; the "who can reply" choice is required in the composer; read replies, hide a reply, block a person, take a post down; messages; analytics. It cannot delete other people's replies.

## What it costs (decide before you start)

X's pricing page (`https://docs.x.com/x-api/getting-started/pricing`, read 2026-12-11) describes **pay per use only**: no subscription, no contract, no minimum spend, and **no free tier**. You buy credits in the developer console (`console.x.com`) and they are used up as the app makes requests. Prices on that page today:

| Action                                  | Price                       |
| --------------------------------------- | --------------------------- |
| Create a post                           | USD 0.015 per post          |
| Create a post that carries a link (URL) | USD 0.200 per post          |
| Read a post                             | USD 0.005 per post returned |
| Read a user                             | USD 0.010 per user returned |
| Read a direct message event             | USD 0.010 each              |
| Send a direct message                   | USD 0.015 each              |

Also on that page: when the balance reaches zero, requests are **blocked** until credit is added; you can turn on **auto-recharge** (needs a saved card) and set a **spending limit** per billing cycle (requests stop when it is reached); X offers a one-time credit of USD 20 to a new paying account after it saves a card and makes a first purchase. So connecting X for the demo needs **a card and a small credit**: at the prices above, 100 plain posts cost USD 1.50. Tell the owner before anyone pays, and set a spending limit.

**Read this before step 3.** X's pages say **OAuth 1.0a is disabled for newly created apps and is scheduled to be retired on 2027-03-31** on most pages, but **2027-01-31** on X's 3-legged OAuth page (`https://docs.x.com/fundamentals/authentication/oauth-1-0a/obtaining-user-access-tokens`, rechecked 2026-12-12): plan for the earlier date (`https://docs.x.com/fundamentals/authentication/overview`). The engine's X connection still signs in with OAuth 1.0a (API Key and API Key Secret, `x.provider.ts`), not with OAuth 2.0. A new app may therefore not connect with this engine version, and the engine will need an OAuth 2.0 update (Client ID and Client Secret) before that date. If step 5 fails on a new app with an authorization error, this is the first thing to suspect: tell the owner, do not keep retrying.

## You need

- An X account for the company (a normal account the Group controls) and its login.
- A card for credits in the X developer console.
- The engine, running, with its administrator signed in.

## Steps

1. **Developer account and app.** `console.x.com` (the Developer Console; X's current pages name it, and do not mention Projects), sign in with the company's X account, accept the Developer Agreement and Policy, fill in the short profile about how you will use the API, then create the app (X's pages call the button **New App** or **Create App**): name `DCC Example Corp`, a description and the use case. **The keys are shown only once at creation: save them at once.**
2. **Buy credits** in the developer console: a small amount, and set a spending limit. (The menu name is not on the pages read: look for Billing or Credits.)
3. **App settings: the callback address.** In the app's settings turn on the authentication settings and add the **callback URL (redirect URI)**. X compares it **exactly** (trailing slash included; up to 10 per app) and its page says that for local development you must use `http://127.0.0.1`, **not** `localhost`. So use `http://127.0.0.1:4007/integrations/social/x`; the engine reads `X_URL` before `FRONTEND_URL` for this address, and open the engine at `http://127.0.0.1:4007` for the connect step (not tested: see the end of the page). **Type of App:** **Web App, Automated App or Bot** (a confidential client). Website URL: the Group's website. **App permissions** (X lists them for OAuth 1.0a, which is what the engine uses): **Read and write** (use **Read, write, and DMs** if you want messages). Save.
4. **Keys.** In the console open **Apps**, the app, the **Keys and tokens** tab: **API Key & Secret** (these are `X_API_KEY` and `X_API_SECRET`; **not** the Bearer token and not the Client ID and Client Secret). If you cannot see them, regenerate: that makes the old ones stop working. Copy each in turn: `Get-Clipboard | node scripts/engine/engine-apps.mjs set X_API_KEY`, then `... set X_API_SECRET`; clear the clipboard. Restart the engine; `engine-apps status` says READY.
5. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, X. Sign in to X as the company's account and **Authorize app**.
6. **Link in DCC** (Social accounts, Register account, network X, the handle, Link to the engine). **First post:** Create content, the X account, a short text, choose "who can reply" (everyone is fine), send for review, a second person approves, publish. Check on x.com.

## Files

Pictures and videos are read by the engine and uploaded to X: they work with the engine on a laptop. X's limit is 280 characters a post unless the account has X Premium (`https://docs.x.com/x-api/posts/creation-of-a-post`). X counts a link as 23 characters; DCC counts the way a person does and X may cut a long post: keep it under 280. Media limits X states (`https://docs.x.com/x-api/media/quickstart/media-upload-chunked`): a picture up to 5 MB; a video up to 20 minutes and 512 MB, or 6 hours and 16 GB when the posting account is Premium or verified (a longer video is refused with 403). Rate limits: 100 posts per 15 minutes per account and 10,000 a day per app (`https://docs.x.com/x-api/fundamentals/rate-limits`); these limits are separate from the cost.

## When it does not work

| What you see                                      | Likely cause                                    | Fix                                                                  |
| ------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| `403` or "insufficient credits" when posting      | No credit, or the spending limit is reached     | Buy credit or raise the limit in the developer console               |
| Authorize works but posting says "not authorized" | App permissions are Read only                   | Set Read and write, then **regenerate** the access and connect again |
| Wrong callback                                    | The address in step 3 differs from the engine's | Copy the exact `redirect_uri` from the error page                    |
| Reading replies fails                             | No credit (reads are charged per post)          | Credit; check the console's usage page                               |

## Cost and time

Credits as above. About an hour. X can change prices and plans without notice: read the pricing page on the day.

Checked 2026-12-11 against `https://docs.x.com/x-api/getting-started/pricing`, `.../getting-started/getting-access`, `https://docs.x.com/fundamentals/developer-apps`, `.../fundamentals/authentication/overview`, `.../fundamentals/authentication/oauth-2-0/authorization-code`, and (post and media limits, rate limits) 2026-12-11 and 2026-12-12 against the pages named in "Files". Still not run on the real network. Not confirmed from any X page: that the engine's OAuth 1.0a sign-in works for a new app; that X counts a link as 23 characters; the name of the console's credits menu.
