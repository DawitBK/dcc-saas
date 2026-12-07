# X (formerly Twitter)

**Status: written from X's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes are in [../../integrations/x.md](../../integrations/x.md).
What DCC does: text up to 280 characters, up to 4 pictures or one video; the "who can reply" choice is required in the composer; read replies, hide a reply, block a person, take a post down; messages; analytics. It cannot delete other people's replies.

## What it costs (decide before you start)

**X's free tier is closed to new developers.** X now sells API use as **pay per use**: you buy credits in the developer console and they are used up as the app makes requests (third-party price lists in December 2026 show about USD 0.015 per post created, more for a post that carries a link, and a small price per post read; X's own pricing page is the authority: `docs.x.com/x-api/getting-started/pricing`). The old fixed Basic plan is closed to new sign-ups. So connecting X for the demo needs **a card and a small credit** (a few dollars covers a demo). Tell the owner before anyone pays.

## You need

- An X account for the company (a normal account the Group controls) and its login.
- A card for credits in the X developer console.
- The engine, running, with its administrator signed in.

## Steps

1. **Developer account and app.** developer.x.com, sign in with the company's X account, accept the developer agreement, create a Project and an App inside it (name `DCC Example Corp`).
2. **Buy credits** in the developer console (Billing or Credits): a small amount.
3. **User authentication settings** (App, Settings, User authentication settings, Set up): App permissions **Read and write** (add **Direct Messages** if you want messages); Type of App **Web App, Automated App or Bot**; **Callback URI / Redirect URL:** `http://localhost:4007/integrations/social/x`; Website URL: the Group's website. Save.
4. **Keys.** App, Keys and tokens: **API Key** and **API Key Secret** (these are `X_API_KEY` and `X_API_SECRET`; **not** the Bearer token and not the Client ID). Regenerate if you cannot see them. Copy each in turn: `Get-Clipboard | node scripts/engine/engine-apps.mjs set X_API_KEY`, then `... set X_API_SECRET`; clear the clipboard. Restart the engine; `engine-apps status` says READY.
5. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, X. Sign in to X as the company's account and **Authorize app**.
6. **Link in DCC** (Social accounts, Register account, network X, the handle, Link to the engine). **First post:** Create content, the X account, a short text, choose "who can reply" (everyone is fine), send for review, a second person approves, publish. Check on x.com.

## Files

Pictures and videos are read by the engine and uploaded to X: they work with the engine on a laptop. X counts a link as 23 characters; DCC counts the way a person does and X may cut a long post: keep it under 280.

## When it does not work

| What you see                                      | Likely cause                                    | Fix                                                                  |
| ------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| `403` or "insufficient credits" when posting      | No credit, or the app has the wrong plan        | Buy credit in the developer console                                  |
| Authorize works but posting says "not authorized" | App permissions are Read only                   | Set Read and write, then **regenerate** the access and connect again |
| Wrong callback                                    | The address in step 3 differs from the engine's | Copy the exact `redirect_uri` from the error page                    |
| Reading replies fails                             | The plan does not include reading, or no credit | Credit; check the plan                                               |

## Cost and time

Credits as above. About an hour. X can change prices and plans without notice: read the pricing page on the day.
