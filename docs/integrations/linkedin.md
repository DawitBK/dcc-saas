# LinkedIn: integration notes

Owner: Wren · Task: W-04 (registration), W-08 (inbox study) · Last updated: 2026-11-17

Source: LinkedIn developer documentation on Microsoft Learn, read on 2026-11-14 (links at the bottom). Official documentation is the authority.
Nothing below has been tested yet. No passwords, keys or tokens are ever written in this file.

## Status

| Step                                                                     | State       | Date | Who |
| ------------------------------------------------------------------------ | ----------- | ---- | --- |
| LinkedIn developer app "DCC (Example Corp)" created                      | not started |      |     |
| App verified by a **super admin** of the Group's LinkedIn Page           | not started |      |     |
| Community Management API, **Development tier** requested                 | not started |      |     |
| Community Management API, **Standard tier** requested (needs screencast) | not started |      |     |
| Test Page (not a company Page) connected in Postiz                       | not started |      |     |

## LinkedIn API version (checked in the engine code 2026-11-15)

LinkedIn's Marketing APIs are versioned by month (header `Linkedin-Version: YYYYMM`), every call must carry a version, and old versions are switched off:
a call with a missing or deprecated version gets an error response. Each version is supported for a minimum of one year. **Checked 2026-12-11:**
version 202511 was sunset on 2026-11-16, version 202306 on 2024-12-16, and **version 202601 will be sunset on 2027-01-15**; the latest version is 202611. Postiz sends a LinkedIn version with its requests. **Postiz v2.25.3 sends `LinkedIn-Version: 202601`** on almost every call (read in
the engine, `linkedin.provider.ts`, 2026-11-17), so the 202511 sunset did not affect posting, **but the 202601 sunset will: from 2027-01-15 those calls are
expected to fail, so the engine must be moved to a newer version before that date.** **Exception:** commenting on a post (`linkedin.provider.ts`
line 801) still sends **`202306`**, which LinkedIn's migration table lists as deprecated since 2024-12-16 (assessment finding F-5); fix it in the engine before LinkedIn comments or inbox replies
are used. If a version Postiz sends is ever sunset, that part of LinkedIn stops working: recheck the versions on every Postiz upgrade.
This is a code finding plus a documentation finding, not a live test: with no LinkedIn app connected, the `202306` comment call has not been tried against LinkedIn. Confirm it on an authorized test Page and check with Dawit before changing the engine.

## What this network lets us do

Through the **Community Management API**, acting as a LinkedIn **Page** (organisation). Postiz has two LinkedIn providers: `linkedin` (a person's
profile) and `linkedin-page` (a company Page). **DCC needs `linkedin-page`.** The DCC adapter maps both to LinkedIn (`portal/engine-client/src/postiz.ts`).

| Capability                                | Offered by LinkedIn                              | What Postiz supports today                                              |
| ----------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| Post as the Page (text, images, video)    | yes                                              | not tested yet (W-01)                                                   |
| Read comments and reactions on Page posts | yes                                              | not built: Postiz has no code that reads them (W-08)                    |
| Comment and reply as the Page             | yes                                              | not built for replies (Postiz only comments under its own posts) (W-08) |
| Direct messages to the Page               | **not offered** in the Community Management docs | n/a                                                                     |
| Page, follower, post and video analytics  | yes                                              | not tested yet (W-06)                                                   |
| Webhooks for social actions               | yes, **Standard tier only**                      | not tested yet                                                          |

So the LinkedIn part of the unified inbox can only be **comments**, not messages.

## What we must ask permission for

All are member permissions: a LinkedIn member who is an **administrator of the Page** grants them by signing in (OAuth). They come with Community
Management API access.

| Need                               | Permissions (exact names)                                           |
| ---------------------------------- | ------------------------------------------------------------------- |
| Post, comment and like as the Page | `w_organization_social`                                             |
| Read the Page's posts and comments | `r_organization_social`, `r_organization_social_feed`               |
| Manage comments and reactions      | `w_organization_social_feed`                                        |
| Manage the Page, read its reports  | `rw_organization_admin` (member must have the `ADMINISTRATOR` role) |
| Mention followers in posts         | `r_organization_followers`                                          |

Which of these Postiz itself requests (read in the engine, `linkedin.provider.ts` and `linkedin.page.provider.ts`, 2026-11-17): `openid`, `profile`, `w_member_social`, `r_basicprofile`, `rw_organization_admin`, `w_organization_social`, `r_organization_social`. **Not requested:** `r_organization_social_feed`, `w_organization_social_feed` (needed to read and manage comments).

## What they require from us

LinkedIn vets the company and the app before giving any access.

**Development tier (first request):**

1. A **registered legal organisation**, for commercial use. The Group's legal name, registered address, website and privacy policy.
2. A **business email address** that LinkedIn verifies. **Personal email addresses are refused.**
3. The app must be **verified by a super admin of the Group's LinkedIn Page**.
4. The app name and logo must not use any part of the LinkedIn or Microsoft names or logos.
5. Ask for Community Management on a **new app with no other LinkedIn API product** (otherwise the option is greyed out).
6. If refused, you cannot re-apply with the same app: you must make a new app (the same applies to a refused Standard request).
7. The Page's super admin has 30 days to approve the app's request to be associated with the Page; the association is permanent (checked 2026-12-11, LinkedIn help article "Associate an app with a LinkedIn Page").

**Standard tier (for real use):**

1. The integration must be finished and working in the Development tier. The Standard request form appears in the developer portal under **My Apps > Products** once Development access is granted. Later changes to the app's functionality may need a new review.
2. A company and product overview, the use case, **test credentials for LinkedIn's reviewers**, and a valid privacy policy.
3. A **high-resolution, downloadable screen recording** (narration recommended) showing: an admin approving access through the full sign-in; posting
   to the Page; how a member's comment on that post is shown in our app; which personal fields of the commenter we show.

**Tell Dawit:** this needs the company's legal details, a public privacy policy page, a company email address, and the Page super admin.
LinkedIn reviewers need to **use** our app with test credentials, but our Postiz is not reachable from outside (by design). How to give reviewers access
safely is a question for Dawit.

## Cost and limits

- **Cost:** no fee is mentioned in the documents read.
- **Development tier:** 500 API calls per app and 100 per member, per 24 hours; no batch calls; webhooks off. The integration must be finished
  **within 12 months** of getting access.
- **Standard tier:** no restrictions stated. Standard limits are not published; they are shown per endpoint in the developer portal (app > Analytics).
- Limits reset at **midnight UTC**. Over the limit the API returns **HTTP 429**. Admins get an email at 75% of the app limit (1 to 2 hours late).

## How long approval takes

- The documents give **no timeline** for Development or Standard tier review. Record the real dates here.
- Development tier: submitted — · answer — · result —
- Standard tier: submitted — · answer — · result —

## Security signals the network exposes

- Page admin roles can be read through the API (organisation access APIs). Whether Postiz exposes this: not checked. Until then, manual review of
  who is an admin of each Group Page.

## Sources (read 2026-11-14; re-read and checked 2026-12-11)

- Community Management overview: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview
- Increasing access (tiers, permissions): https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access
- Community Management app review: https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review
- Rate limits: https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits
- Versioning: https://learn.microsoft.com/en-us/linkedin/marketing/versioning
- Migrations (version sunset dates): https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations
- Quick start (apply for access): https://learn.microsoft.com/en-us/linkedin/marketing/quick-start
- Associate an app with a Page: https://www.linkedin.com/help/linkedin/answer/a548360/associate-an-app-with-a-linkedin-page

Checked 2026-12-11: the permission names, the Development tier limits (500 per app and 100 per member per day, no batch calls, no webhooks, 12 months), the refusal rule, the business e-mail and Page-verification checks, the rate-limit reset (midnight UTC), the HTTP 429 and the 75% alert (1 to 2 hours late) all match these pages. Not confirmed on any official page: that "no fee" applies (the pages simply do not mention one).
