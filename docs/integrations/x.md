# X (formerly Twitter): integration notes

Owner: Wren · Task: W-04 (registration), W-08 (inbox study) · Last updated: 2026-12-11

Source: X developer documentation (docs.x.com), read on 2026-11-14 (links at the bottom). Official documentation is the authority, and **prices
can change**: the X Developer Console is the final word. Nothing below has been tested yet. No passwords, keys or tokens are ever written in this file.

## Status

| Step                                                         | State       | Date | Who |
| ------------------------------------------------------------ | ----------- | ---- | --- |
| Developer account at console.x.com (owner agreed with Dawit) | not started |      |     |
| App "DCC (Example Corp)" created                             | not started |      |     |
| **Payment method and spending limit** set (Dawit arranges)   | not started |      |     |
| Test account (not a company account) connected in Postiz     | not started |      |     |

## What this network lets us do

| Capability                         | Offered by X                 | What Postiz supports today                           |
| ---------------------------------- | ---------------------------- | ---------------------------------------------------- |
| Publish posts, replies and threads | yes                          | not tested yet (W-01)                                |
| Upload media (images, video)       | yes                          | not tested yet (W-06)                                |
| Read posts, mentions and replies   | yes (post search and lookup) | not built: Postiz has no code that reads them (W-08) |
| Hide replies to our posts          | yes                          | not tested yet                                       |
| Read and send direct messages      | yes                          | not built (W-08)                                     |

## What we must ask permission for

X uses OAuth 2.0 scopes, granted by signing in to the account:

| Need                            | Scopes (exact names)                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| Post                            | `tweet.write`, `tweet.read`, `users.read`                                                  |
| Upload media                    | `media.write` (X now calls it a deprecated alias of `media`; existing tokens keep working) |
| Read mentions and replies       | `tweet.read`, `users.read`                                                                 |
| Hide replies                    | `tweet.moderate.write`                                                                     |
| Direct messages                 | `dm.read`, `dm.write`                                                                      |
| Stay connected (refresh tokens) | `offline.access`                                                                           |

Access tokens last **2 hours**. A refresh token is issued **only** with `offline.access`; without it Postiz would lose the account every 2 hours.
Which scopes Postiz requests (read in the engine, `x.provider.ts`, 2026-11-17): none in code. Postiz signs in to X with **OAuth 1.0a**, so the access level (read, write, direct messages) is the **app permission set in the X developer portal**, not a scope list. For the inbox the app must be set to "Read, write, and DMs" (X's current wording; older pages say "Read and write and Direct message").
**Checked 2026-12-11:** X's authentication overview says **OAuth 1.0a is disabled for newly created apps and is scheduled to be retired on 2027-03-31** on most pages, but **2027-01-31** on X's 3-legged OAuth page (`https://docs.x.com/fundamentals/authentication/oauth-1-0a/obtaining-user-access-tokens`, rechecked 2026-12-12): plan for the earlier date; new apps must use OAuth 2.0 (authorization code flow with PKCE; Client ID and Client Secret). Postiz's X provider still uses OAuth 1.0a (API Key and Secret), so a new app may not connect, and the engine needs an OAuth 2.0 update before that date. Local callback addresses: X's developer-apps page says to use `http://127.0.0.1`, not `localhost`, and the address must match exactly (up to 10 per app).

## What they require from us

1. A developer account at **console.x.com** and an app. The page read mentions **no review or approval step**.
2. **Paid usage.** The X API is now **pay-per-use with credits** bought in advance in the Developer Console. No free tier is described.
   Requests are **blocked when the balance reaches zero**, so publishing to X stops silently if credits run out. Auto-recharge needs a saved card;
   spending limits are optional.

**Tell Dawit now:** X needs a **company payment card** and a monthly budget before anything can be tested.

## Cost and limits

Prices from the X pricing page, 2026-11-14 (check the Developer Console before relying on them):

| Action                           | Price per request or item |
| -------------------------------- | ------------------------- |
| Create a post                    | $0.015                    |
| Create a post **with a link**    | **$0.200**                |
| Read a post (each post returned) | $0.005                    |
| Read a DM event (each returned)  | $0.010                    |
| Send a DM                        | $0.015                    |

- The same item read twice within 24 hours is charged once.
- Pay-per-use is capped at **3 million post reads per month**; more needs an Enterprise plan.
- **Design impact:** the reconciliation job (W-05) and the inbox (W-08) both **read** X data, and every read costs money. How often they poll X
  must be set with the cost in mind. A post with a link costs over 13 times a plain post: worth telling the content teams.
- Also priced: read a user $0.010, create a post "summoned" $0.010, owned reads (your own data) $0.001.
- Rate limits (checked 2026-12-11, https://docs.x.com/x-api/fundamentals/rate-limits): create a post 100 per 15 minutes per user and 10,000 per 24 hours per app; media upload start, append and finish 1,875 per 15 minutes per user; send a direct message 15 per 15 minutes per user and 1,440 per 24 hours. Rate limits and billing are separate: you can hit a limit at no cost, or stay within limits and still be charged.
- Credits: auto-recharge needs a saved default card (at most one top-up per 5 minutes) and pauses at a zero balance; a spending limit per billing cycle blocks requests when reached. A new paying account gets a one-time USD 20 credit after saving a card and a first purchase.
- Post text: 280 characters unless the account has X Premium; media: picture 5 MB, video 20 minutes and 512 MB (Premium or verified: 6 hours and 16 GB).

## How long approval takes

- No approval step described: access should be immediate once credits are bought. Record what really happened.
- Account created: — · Credits bought: —

## Security signals the network exposes

- Not checked yet. Until checked: manual review of who can sign in to each Group account.

## Sources (read 2026-11-14)

- About the X API: https://docs.x.com/x-api/getting-started/about-x-api
- Pricing: https://docs.x.com/x-api/getting-started/pricing
- OAuth 2.0 authorization code flow (scopes, tokens): https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
- Developer apps (console, keys, callbacks): https://docs.x.com/fundamentals/developer-apps
- Authentication overview (OAuth 1.0a status): https://docs.x.com/fundamentals/authentication/overview
- Getting access: https://docs.x.com/x-api/getting-started/getting-access
- Rate limits: https://docs.x.com/x-api/fundamentals/rate-limits
- Create a post: https://docs.x.com/x-api/posts/creation-of-a-post · Media upload: https://docs.x.com/x-api/media/quickstart/media-upload-chunked

Checked again 2026-12-11 (pricing and the pages above). Still not run on the real network.
