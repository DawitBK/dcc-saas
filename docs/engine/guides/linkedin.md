# LinkedIn (a profile first, then the Company Pages)

**Status: written from LinkedIn's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes are in [../../integrations/linkedin.md](../../integrations/linkedin.md) and ../../integrations/linkedin-application.md.
What DCC does: text up to 3000 characters, up to 9 pictures (or a carousel made into a PDF), one video, or **one PDF document**; read comments, delete comments, take a post down; analytics. It cannot hide a comment or send messages.

## The catch you must know before you start

**All of the Group's real LinkedIn accounts are Company Pages** (`linkedin.com/company/...`). Posting as a Page needs the permission `w_organization_social`, which comes with LinkedIn's **Community Management API** product. LinkedIn **reviews** that access (it checks the use case, a verified business e-mail, the verified organisation and its website and domain, and that the app is verified by a LinkedIn Page of the same organisation). Today the Community Management API is open only to **registered legal organisations, for commercial use**, and a personal e-mail address fails the check. It starts on a "Development" tier (500 calls a day for the app, 100 a day per member, no batch calls, no webhooks; the integration must be built and tested within 12 months). Moving to "Standard" is a second request, in the developer portal under **My Apps > Products**, that asks for a screen recording of the app and test credentials for LinkedIn's reviewers. **LinkedIn does not state a review time**: plan for days to weeks. **A refused app cannot be resubmitted** (this is true for the Development request and for the Standard request): you would have to create a new app and ask again, so read the application guide before you press submit.

A **personal profile** can be posted to today with the product "Share on LinkedIn" (`w_member_social`), which LinkedIn lists as a self-serve product. It is a good first proof, and it is not the product: the Group posts as its Pages. One more catch, **not yet tried**: the engine's personal "LinkedIn" channel also asks for `r_basicprofile`, `rw_organization_admin`, `w_organization_social` and `r_organization_social`. LinkedIn's permission table lists those only under the Community Management (and Advertising) products, never under Share on LinkedIn or Sign In with LinkedIn, so with only the self-serve products LinkedIn will probably refuse the sign-in with a scope error. If it does, the way forward is the Community Management request, or a small change to the engine so the personal channel asks only for member permissions.

## You need

- A LinkedIn account that **administers** the Company Page.
- A **LinkedIn Page** to tie the app to (a LinkedIn app must be associated with a Page; it is a label and does not decide where posts go). For a first test use a small test Page. The Page's **super admin** must approve the app's request to be associated with the Page (they have 30 days); the link is permanent and cannot be moved to another Page, so pick the Page with care.
- The engine, running, with its administrator signed in.

## Steps (profile first)

1. **Create the app.** linkedin.com/developers, Create app. Name `DCC (Example Corp)`, choose the Page, upload a logo, accept the terms.
2. **Add the products.** In the app's Products tab, request **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect** (LinkedIn's pages call them self-serve and state no review time).
3. **Redirect addresses.** Auth tab, "Authorized redirect URLs for your app": add `http://localhost:4007/integrations/social/linkedin` and `http://localhost:4007/integrations/social/linkedin-page`. Save. (LinkedIn's rules: each address must be absolute, must match the one the engine sends exactly, and may not contain a `#`. LinkedIn's page says to add the address "via HTTPS"; whether it accepts plain `http://localhost` has not been checked here. If the app refuses the address, note it on this page.)
4. **The two values.** Auth tab: **Client ID** and **Primary Client Secret**. Copy each in turn: `Get-Clipboard | node scripts/engine/engine-apps.mjs set LINKEDIN_CLIENT_ID`, then `... set LINKEDIN_CLIENT_SECRET`; clear the clipboard. Restart the engine (`docker compose -f compose.postiz.yml --env-file postiz.env up -d`); `engine-apps status` says READY.
5. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, **LinkedIn** (the profile), allow. If LinkedIn refuses with a scope error, note it on this page and go to the Company Page steps.
6. **Link in DCC** (Social accounts, Register account, network LinkedIn, Link to the engine) and publish a short text post after a second person approves it.

## Steps (Company Page: the real thing)

1. **Read** ../../integrations/linkedin-application.md and the draft in ../../integrations/APP-APPLICATION-DRAFTS.md.
2. **Create a new app for it** (LinkedIn's own guidance: request Community Management only on a new app that has no other API product; if another product is on the app, the request option is greyed out), tied to the **real Company Page** of the Group. The Page's super admin must approve the app, and the app owner's business e-mail (not a personal one), the organisation's legal name, registered address, website and privacy policy must be ready. The app name and logo must not contain any part of the LinkedIn or Microsoft names or logos.
3. In the app's Products tab request **Community Management API** (it includes `w_organization_social`, `r_organization_social`, `rw_organization_admin`). Fill the use case honestly: the Group's own Pages, posted to by approved staff through an approval system. This first request is the Development tier. The screen video of DCC (publish flow and approvals) is asked for later, in the Standard tier request.
4. While it is pending, nothing else can be done for Company Pages. When the Development tier is granted, redo steps 3 to 6 above with the new app's values and Add Channel, **LinkedIn Page**; choose the Company Page. Build and test inside the 12 months, then send the Standard tier request (My Apps > Products).
   4a. **Keep an eye on the API version.** The engine sends `LinkedIn-Version: 202601` on its posting calls. LinkedIn will switch version 202601 off on **2027-01-15**, after which those calls fail, so the engine must be moved to a newer version (the latest is 202611) before then. Its comment call still sends `202306`, which LinkedIn switched off on 2024-12-16. Details: [../../integrations/linkedin.md](../../integrations/linkedin.md).
5. **Comments:** reply is not offered from DCC; delete and take-down are.

## Files

Pictures, a video and a PDF are read by the engine and uploaded to LinkedIn, so they work with the engine on a laptop. A PDF post takes no other file with it.

## When it does not work

| What you see                                                            | Likely cause                                                               | Fix                                                                          |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `redirect_uri` does not match                                           | The address in the app differs from the engine's                           | Copy the exact `redirect_uri` from the error page's address bar into the app |
| "Invalid scope" (HTTP 401; some screens say `unauthorized_scope_error`) | The personal channel asks for permissions the app's products do not give   | Community Management request, or the engine change above                     |
| The Company Page is not offered                                         | The person is not a Page administrator, or the product is not approved yet | Make them administrator; wait for approval                                   |
| "missing client_id"                                                     | Values not set or the engine not restarted                                 | Step 4                                                                       |

## Cost and time

No fee. The profile test takes under an hour. The Company Page review time is LinkedIn's; ask early.

Checked 2026-12-11 (read from the pages, not run on the network) against: https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review, https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access, https://learn.microsoft.com/en-us/linkedin/marketing/quick-start, https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview, https://learn.microsoft.com/en-us/linkedin/marketing/versioning, https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations, https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow, https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin and LinkedIn's help article "Associate an app with a LinkedIn Page" (https://www.linkedin.com/help/linkedin/answer/a548360/associate-an-app-with-a-linkedin-page). Not confirmed on any official page: the exact button names for creating the app and for the Page approval, the name "Primary Client Secret", and whether plain `http://localhost` is accepted as a redirect address.
