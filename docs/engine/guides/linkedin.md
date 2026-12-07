# LinkedIn (a profile first, then the Company Pages)

**Status: written from LinkedIn's documentation (read 2026-12-01) and the engine's code. Not yet run on the real network.** The longer notes are in [../../integrations/linkedin.md](../../integrations/linkedin.md) and ../../integrations/linkedin-application.md.
What DCC does: text up to 3000 characters, up to 9 pictures (or a carousel made into a PDF), one video, or **one PDF document**; read comments, delete comments, take a post down; analytics. It cannot hide a comment or send messages.

## The catch you must know before you start

**All of the Group's real LinkedIn accounts are Company Pages** (`linkedin.com/company/...`). Posting as a Page needs the permission `w_organization_social`, which comes with LinkedIn's **Community Management API** product. LinkedIn **reviews** that access (it checks the use case, a verified business e-mail, the verified organisation and its website, and that the app is tied to a LinkedIn Page of the same organisation). It starts on a "Development" tier with a low daily call limit; moving to "Standard" is a second request that asks for a screen recording of the app. **LinkedIn does not state a review time**: plan for days to weeks. **A refused app cannot be resubmitted**: you would have to create a new app and ask again, so read the application guide before you press submit.

A **personal profile** can be posted to today with the self-serve product "Share on LinkedIn" (`w_member_social`). It is a good first proof, and it is not the product: the Group posts as its Pages. One more catch, read from the engine's code and **not yet tried**: the engine's personal "LinkedIn" channel also asks for the organisation permissions, so with only the self-serve products LinkedIn may answer `unauthorized_scope_error`. If it does, the way forward is the Community Management request, or a small change to the engine so the personal channel asks only for member permissions.

## You need

- A LinkedIn account that **administers** the Company Page.
- A **LinkedIn Page** to tie the app to (a LinkedIn app must be associated with a Page; it is a label and does not decide where posts go). For a first test use a small test Page.
- The engine, running, with its administrator signed in.

## Steps (profile first)

1. **Create the app.** linkedin.com/developers, Create app. Name `DCC (Example Corp)`, choose the Page, upload a logo, accept the terms.
2. **Add the products.** In the app's Products tab, request **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect** (both self-serve, usually instant).
3. **Redirect addresses.** Auth tab, "Authorized redirect URLs for your app": add `http://localhost:4007/integrations/social/linkedin` and `http://localhost:4007/integrations/social/linkedin-page`. Save.
4. **The two values.** Auth tab: **Client ID** and **Primary Client Secret**. Copy each in turn: `Get-Clipboard | node scripts/engine/engine-apps.mjs set LINKEDIN_CLIENT_ID`, then `... set LINKEDIN_CLIENT_SECRET`; clear the clipboard. Restart the engine (`docker compose -f compose.postiz.yml --env-file postiz.env up -d`); `engine-apps status` says READY.
5. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, **LinkedIn** (the profile), allow. If LinkedIn refuses with a scope error, note it on this page and go to the Company Page steps.
6. **Link in DCC** (Social accounts, Register account, network LinkedIn, Link to the engine) and publish a short text post after a second person approves it.

## Steps (Company Page: the real thing)

1. **Read** ../../integrations/linkedin-application.md and the draft in ../../integrations/APP-APPLICATION-DRAFTS.md.
2. **Create a new app for it** (LinkedIn's own guidance: use a new app for the Community Management request, not the one used for anything else), tied to the **real Company Page** of the Group. The Page and the app owner's business e-mail must be verifiable (a company e-mail address and the company website).
3. In the app's Products tab request **Community Management API** (it includes `w_organization_social`, `r_organization_social`, `rw_organization_admin`). Fill the use case honestly: the Group's own Pages, posted to by approved staff through an approval system. Record a short screen video of DCC (publish flow and approvals) if asked.
4. While it is pending, nothing else can be done for Company Pages. When approved, redo steps 3 to 6 above with the new app's values and Add Channel, **LinkedIn Page**; choose the Company Page.
5. **Comments:** reply is not offered from DCC; delete and take-down are.

## Files

Pictures, a video and a PDF are read by the engine and uploaded to LinkedIn, so they work with the engine on a laptop. A PDF post takes no other file with it.

## When it does not work

| What you see                    | Likely cause                                                                 | Fix                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `redirect_uri` does not match   | The address in the app differs from the engine's                             | Copy the exact `redirect_uri` from the error page's address bar into the app |
| `unauthorized_scope_error`      | The personal channel asks for organisation permissions the app does not have | Community Management request, or the engine change above                     |
| The Company Page is not offered | The person is not a Page administrator, or the product is not approved yet   | Make them administrator; wait for approval                                   |
| "missing client_id"             | Values not set or the engine not restarted                                   | Step 4                                                                       |

## Cost and time

No fee. The profile test takes under an hour. The Company Page review time is LinkedIn's; ask early.
