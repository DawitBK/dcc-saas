# TikTok (later: needs a public https address and TikTok's audit)

**Status: written from TikTok's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network. Do this one last.** The longer notes are in [../../integrations/tiktok.md](../../integrations/tiktok.md).
What DCC does: a video, or up to 10 pictures, with TikTok's own settings in the composer (privacy level is required; comments, duet, stitch, music, "made with AI", brand content). It cannot read or moderate comments yet.

## Why it comes last

1. **TikTok does not accept `http://localhost` as a redirect address.** The engine needs a **public https address** (for example a Cloudflare Tunnel to the laptop's engine: a separate piece of work, with the engine's `FRONTEND_URL`, `MAIN_URL` and `NEXT_PUBLIC_BACKEND_URL` changed to that address).
2. **A TikTok app that has not passed TikTok's audit can post only privately.** TikTok's documentation says content from an unaudited client is restricted to private viewing (posts go out as "only me"), at most 5 users can post in 24 hours, and the posting account must be private. A post to a public account is refused at the first call with `unaudited_client_can_only_post_to_private_accounts`. Passing the audit lifts this; posts made privately before the audit do not become public afterwards.
3. The permission `video.publish` itself needs TikTok's app review (days to two weeks), separate from the audit.
4. TikTok fetches pictures and videos from a public address, so it needs public media storage too.

## You need

- A TikTok account for the company, set **private** for the unaudited tests.
- A TikTok developer account (developers.tiktok.com) and a **company website and privacy/terms pages** (the app review asks for them).
- A public https address for the engine, and public media storage.

## Steps (after the above exists)

1. **Create the app.** developers.tiktok.com, Manage apps, Connect an app. Fill the name, category, description, website, terms and privacy URLs.
2. **Products.** Add **Login Kit** and **Content Posting API** (enable **Direct Post**). Scopes: `user.info.basic`, `video.publish` (and `video.upload`).
3. **Redirect URI:** `https://<the engine's public address>/integrations/social/tiktok`. Save. Copy the **Client key** and **Client secret**.
4. **Give them to the engine:** `Get-Clipboard | node scripts/engine/engine-apps.mjs set TIKTOK_CLIENT_ID`, then `... set TIKTOK_CLIENT_SECRET`; clear the clipboard; restart the engine.
5. **Submit for review** with a demo video of the flow (DCC's publish and approvals). While it is pending, use the **sandbox** (add the company account as a target user) if TikTok offers it for your app.
6. **Connect and link** as in the other guides; **first post** with privacy level "Only me". Check in the TikTok app that the draft or private post is there.
7. When the audit is passed, set the privacy level to public in the composer.

## Cost and time

No fee. Reviews and the audit take days to weeks.
