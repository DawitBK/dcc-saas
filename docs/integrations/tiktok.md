# TikTok: integration notes

Owner: Wren · Task: W-04 (registration), W-08 (inbox study) · Last updated: 2026-12-11

Source: TikTok for Developers documentation, read on 2026-11-14 (links at the bottom). Official documentation is the authority.
Nothing below has been tested yet. No passwords, keys or tokens are ever written in this file.

## Status

| Step                                                              | State       | Date | Who |
| ----------------------------------------------------------------- | ----------- | ---- | --- |
| TikTok developer app "DCC (Example Corp)" registered              | not started |      |     |
| Content Posting API product added, Direct Post enabled            | not started |      |     |
| `video.publish` scope approved for the app                        | not started |      |     |
| Domain or URL prefix verified (for photo posts)                   | not started |      |     |
| **Audit** requested (to allow public posts)                       | not started |      |     |
| Test account (private, not a company account) connected in Postiz | not started |      |     |

## What this network lets us do

| Capability                                      | Offered by TikTok (docs read)                      | What Postiz supports today                         |
| ----------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| Post a video directly to the account            | yes (Direct Post)                                  | not tested yet (W-01)                              |
| Send a video to the creator's TikTok as a draft | yes (Upload flow, scope `video.upload`)            | not tested yet                                     |
| Post photos                                     | yes, only from a **verified domain or URL prefix** | not tested yet                                     |
| Read or reply to comments                       | **not in the Content Posting docs**                | none: Postiz asks only `video.*` and `user.info.*` |
| Read or reply to direct messages                | **not in the Content Posting docs**                | n/a                                                |

**Every TikTok post is a video or photos.** Text-only publish cannot post to TikTok; media upload (W-06) is a precondition.
**Inbox risk:** the docs read offer no comment or message API. Whether another TikTok product (for example TikTok's business APIs) offers it for our
accounts is **not checked yet**. This is the highest inbox risk of the six networks. Report to Dawit in W-08.

## What we must ask permission for

| Need              | Scope (exact name)                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct Post       | `video.publish` (the app must be approved for it)                                                                                              |
| Upload as a draft | `video.upload` (the app must be approved for it)                                                                                               |
| Account details   | `user.info.basic` (the engine also asks `user.info.profile`, `user.info.stats`, `video.list`; it refuses the connection if one is not granted) |

## What they require from us

1. A registered developer app with the **Content Posting API** product and **Direct Post** turned on.
2. **Audit.** Until the app passes TikTok's audit (a check of compliance with its terms):
   - everything posted through the app is **private (`SELF_ONLY`)**, visible only to the account owner;
   - **at most 5 accounts** can post through the app in 24 hours, and each must be **set to private** when posting.
     The audit form asks for **usage estimates**, which set how many creators can post per 24 hours. **An unaudited app is not usable for the Group.**
3. **Mandatory screen rules** for whoever builds the posting screen. TikTok requires: show the account's nickname from a fresh "creator info" query;
   the person must **choose privacy by hand** (no default); comment, duet and stitch switches **off by default**; a **music usage declaration** before
   the publish button; a **commercial content** disclosure (off by default, with "Your brand" / "Branded content" choices); a preview; no added
   watermarks; content sent only after explicit consent.
   **These affect DCC, not only Postiz:** in DCC the approver approves the content, but TikTok wants these choices made in the posting screen. How
   DCC's content and approval screens capture them (Riley, Harper) and whether the auditor accepts it is a question for Dawit.
4. Photo posts are pulled by TikTok from a **verified domain or URL prefix** (verified under the app's **URL properties**: by DNS signature on a domain, or by a signature file on a URL prefix; https, no redirects), so the media must sit on a public address we own. Same problem as Instagram. In the engine's code a video is uploaded by the engine (`FILE_UPLOAD`) and needs no verified address.
5. **App review.** The demo video (at least one, up to 5, 50 MB each) must show every product and scope; an app not approved before must demo in a **sandbox** (up to 10 target accounts; the sandbox gives no access to the Content Posting API for public videos). The website must be a real public site with the terms and privacy pages visible.

## Cost and limits

- **Cost:** no fee mentioned in the documents read.
- **Posts:** about **15 posts per day per account** through Direct Post, shared with every other app posting to that account (may vary).
- **Starting a post:** 6 requests per minute per account token.
- **Video formats:** MP4 (recommended), QuickTime (MOV), WebM; up to 4 GB; 360 to 4096 pixels on each side; 23 to 60 frames per second. The longest video
  the API accepts is 10 minutes; the maximum for each account comes from the creator info query and must be enforced (Media Transfer Guide, read 2026-12-11).
- **Pictures:** JPEG or WebP, up to 20 MB each, at most 1080p.
- **Caption (title):** up to 2200 characters.
- **Errors worth knowing** (Direct Post reference): `unaudited_client_can_only_post_to_private_accounts`, `url_ownership_unverified` (a picture address not under a verified domain or URL prefix), `reached_active_user_cap`, `spam_risk_too_many_posts`, `privacy_level_option_mismatch`.

## How long approval takes

- The documents read (re-read 2026-12-11) give **no timeline** for scope approval, app review or audit. Record the real dates here.
- Audit: submitted — · answer — · result —

## Security signals the network exposes

- Not checked yet. Until checked: manual review of who can sign in to each Group account.

## Sources (read 2026-11-14)

- Content Posting API, get started (Direct Post): https://developers.tiktok.com/doc/content-posting-api-get-started
- Direct Post API reference: https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- Content sharing guidelines (audit, limits, UX rules): https://developers.tiktok.com/doc/content-sharing-guidelines
- Create an app, sandbox and review: https://developers.tiktok.com/doc/getting-started-create-an-app , https://developers.tiktok.com/doc/add-a-sandbox , https://developers.tiktok.com/doc/app-review-guidelines
- Media transfer guide (URL ownership, limits): https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
- Scopes: https://developers.tiktok.com/doc/tiktok-api-scopes · Login Kit (redirect rules): https://developers.tiktok.com/doc/login-kit-web
- Audit application form: https://developers.tiktok.com/application/content-posting-api

Checked again 2026-12-11 against the pages above (the first four sources were read 2026-11-14). Still not run on the real network.
