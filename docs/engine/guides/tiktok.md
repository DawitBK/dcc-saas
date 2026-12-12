# TikTok (later: needs a public https address and TikTok's audit)

**Status: written from TikTok's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network. Do this one last.** The longer notes are in [../../integrations/tiktok.md](../../integrations/tiktok.md).
What DCC does: a video, or up to 10 pictures, with TikTok's own settings in the composer (privacy level is required; comments, duet, stitch, music, "made with AI", brand content). It cannot read or moderate comments yet.

## Why it comes last

1. **TikTok wants an https redirect address.** Its Login Kit page says a redirect address must be absolute, start with `https`, have no `?` part and no `#` part, be under 512 characters, and be registered in the app's Login Kit settings (at most 10 per app); it does not say whether `http://localhost` is an exception, so assume it is not. The engine needs a **public https address** (for example a Cloudflare Tunnel to the laptop's engine: a separate piece of work, with the engine's `FRONTEND_URL`, `MAIN_URL` and `NEXT_PUBLIC_BACKEND_URL` changed to that address).
2. **A TikTok app that has not passed TikTok's audit can post only privately.** TikTok's documentation says content from an unaudited client is restricted to private viewing (posts go out as "only me", `SELF_ONLY`), at most 5 users can post in 24 hours, and every account posting through the app must be set to private at the time of posting. A post to a public account is refused with `unaudited_client_can_only_post_to_private_accounts`. The audit is requested with TikTok's form (`https://developers.tiktok.com/application/content-posting-api`); the form asks for usage estimates, and they set how many creators can post per 24 hours. TikTok says the account owner can make an earlier private post public by hand: make the account public first, then set each post to "Everyone".
3. The permission `video.publish` itself needs TikTok's app review, separate from the audit. TikTok's pages give no time for either: record the real dates.
4. **Pictures** are fetched by TikTok from a public address, and that address must be under a domain or URL prefix you have verified with TikTok (see "Steps", step 1), so pictures need public media storage on an address the Group owns. **Videos:** in the engine's code a video is uploaded by the engine itself (`FILE_UPLOAD`), so it does not need that.

## You need

- A TikTok account for the company, set **private** for the unaudited tests.
- A TikTok developer account (developers.tiktok.com) and a **company website with the terms and privacy pages visible on it** (the app review asks for them). TikTok's review guidelines say the website must be a real, finished, public site (not a landing page or a login page), and the links to the terms and privacy pages must be visible without opening a menu.
- A public https address for the engine, and public media storage (for pictures).

## Steps (after the above exists)

1. **Create the app.** developers.tiktok.com, sign in, click the profile icon, **Manage apps**, **Connect an app**, choose the organisation that owns the app (TikTok advises an organisation, not a personal account), **Confirm**. Fill the app page: app icon (1024 x 1024 px, JPEG or PNG, up to 5 MB), name, category, description, platform **Web** with the website address, and the terms and privacy addresses. Then verify the addresses: **URL properties**, switch to **Production**, **Verify properties**, by Domain or by URL prefix (for a prefix you download a signature file and put it at that address). Do the same for the address where the engine's pictures are stored: TikTok only pulls pictures from a verified domain or URL prefix (https, a domain name not an IP address, no redirects).
2. **Products and scopes.** In Products click **Add products** and add **Content Posting API** (turn on its **Direct Post** configuration) and **Login Kit**. In **Scopes** add the scopes. The engine asks for six and refuses the connection if one is missing, so add all of them: `user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`, `video.publish`, `video.upload`. (`video.publish` posts directly; `video.upload` sends a draft to the creator's TikTok inbox.) TikTok's review guidelines say unneeded scopes delay the review, so add no others.
3. **Redirect URI:** in the **Login Kit** settings add `https://<the engine's public address>/integrations/social/tiktok`. Save. Copy the **Client key** and **Client secret** (shown on the app page under credentials).
4. **Give them to the engine:** `Get-Clipboard | node scripts/engine/engine-apps.mjs set TIKTOK_CLIENT_ID`, then `... set TIKTOK_CLIENT_SECRET`; clear the clipboard; restart the engine.
5. **Submit for review.** In **App review** explain how each product and scope is used, upload at least one demo video of the whole flow (up to 5 videos, up to 50 MB each; every product and scope must appear in it; the website shown must be the website you submitted), **Save**, **Submit for review**. A first review must show the flow in a **sandbox**: switch the toggle next to the app name to **Sandbox**, **Create Sandbox**, configure it and **Apply changes**; then **Sandbox settings**, **Target users**, **Add account** (up to 10 accounts, each must sign in and accept TikTok's developer terms; it can take up to an hour to show). TikTok says the sandbox does **not** give access to the Content Posting API for public videos, and an app still in development or testing is not approved.
6. **Connect and link** as in the other guides; **first post** with privacy level "Only me". Check in the TikTok app that the draft or private post is there.
7. When the audit is passed, set the privacy level to public in the composer.

## Limits TikTok states

Videos: MP4, WebM or MOV, up to 4 GB, 360 to 4096 pixels on each side, 23 to 60 frames per second; the longest a creator may post comes from TikTok for each account. Pictures: JPEG or WebP, up to 20 MB each, at most 1080p. Caption (title): up to 2200 characters. About 15 posts a day per account (shared with every app posting to that account); starting a post is limited to 6 requests a minute per account token.

## Cost and time

TikTok's pages mention no fee. They give no time for the app review or the audit.

Checked 2026-12-11 against TikTok's pages (all under `https://developers.tiktok.com/doc/`): `getting-started-create-an-app`, `add-a-sandbox`, `app-review-guidelines`, `content-sharing-guidelines`, `content-posting-api-get-started`, `content-posting-api-reference-direct-post`, `content-posting-api-media-transfer-guide`, `login-kit-web`, `tiktok-api-scopes`. Still not run on the real network.
