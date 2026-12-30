# User acceptance test scripts, one per role (L-18)

Owner: Dawit. Run by: Avery with one business user per role, on the test server, with test people and fictional companies.
Each script is what that role **must be able to do** and what it **must not**. Both halves matter: a role that can do too much
is a failed test.

The permissions come from one table, `portal/contracts/src/permissions.ts`. If a script here and that table disagree, the table
is what the system does: report the disagreement to Dawit, do not "fix" the script.

## How to run a script

1. Sign in as the test person for the role (password and authenticator code).
2. Do each line. Write **pass** only if you saw the expected result yourself.
3. For a failure, copy the **request id** from the message on the screen.
4. Sign out. Hand the sheet to Avery, who files one issue per failure.

**Approvers need the right kind of post.** The approval rule of a category names who decides it, so a company executive or Group marketing cannot approve a routine post. The table is in [UAT-WEEK](UAT-WEEK-2026-12-28.md).

Until the screens for a step exist, that step is marked "waits for screen" and is not a failure.

## Roles at Group level

### Group administrator

| Must be able to                                                                                                                                                                                | Must not be able to                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| See every company, brand, account, person and item of the Group                                                                                                                                | Create, submit, review, approve or publish content |
| Create a company and a brand                                                                                                                                                                   | Read or export the audit trail                     |
| Register a social account; set its owner and backup administrator; change its status                                                                                                           | Open or change an incident                         |
| Grant and remove any role in any company, and group-level roles (after signing in again if the sign-in is older than 15 minutes); give a **new** person their first role by typing their email | Grant themselves a role                            |
| Freeze publishing for a company or one account, and lift it (lifting asks for a recent sign-in)                                                                                                | See anything of another group                      |

### Group CTO and Security administrator (same rights)

| Must be able to                                                                                                                  | Must not be able to                           |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| See everything of the Group                                                                                                      | Create or change companies, accounts or roles |
| Read, search and export the audit trail (export asks for a recent sign-in)                                                       | Create, approve or publish content            |
| Verify the audit chain                                                                                                           |                                               |
| Open, update and resolve incidents                                                                                               |                                               |
| Freeze and lift a freeze                                                                                                         |                                               |
| Sign a person out of DCC everywhere (asks for a recent sign-in; the person keeps their roles and signs in again through the SSO) | Give or remove a role                         |

### Group marketing

| Must be able to                                                                                                               | Must not be able to                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| See everything of the Group                                                                                                   | Create or publish content                                                         |
| See the approval queue of every company; comment, approve, reject                                                             | Approve an item they wrote a version of (they cannot write, so this cannot arise) |
| Receive a notification when any company submits content                                                                       | Change accounts or roles; read the audit trail                                    |
| Read incidents                                                                                                                | Open or change an incident                                                        |
| Give the communications confirmation that lifts the freeze of a serious incident (a second person must give the security one) | Start a freeze, or lift one on their own                                          |

### Auditor

| Must be able to                                                      | Must not be able to                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| See companies, brands and accounts in their scope                    | See content items or people                                                           |
| Read, search and export the audit trail in their scope; read reports | Change anything at all: every button that changes data is absent, and the API refuses |

## Roles at company level

Run each of these in company A, and for every "must not" also try the same on a record of company B: the answer must be
"not found".

### Company administrator

| Must be able to                                                                                | Must not be able to                                                                  |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| See everything of their company                                                                | Create a company                                                                     |
| Create brands; register and manage social accounts                                             | Create, approve or publish content                                                   |
| Grant and remove company-level roles in their company, including another company administrator | Grant a group-level role; grant anything in another company; grant themselves a role |
| Freeze and lift a freeze for their company                                                     | Read the audit trail; change an incident                                             |

### Company executive

| Must be able to                                                                  | Must not be able to                                                                                          |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| See everything of their company                                                  | Create or edit content                                                                                       |
| Comment, approve, reject; publish approved content                               | Publish content that is not approved, or to a frozen or archived account                                     |
| Open and manage incidents; start a freeze and lift an ordinary one               | Manage accounts or roles                                                                                     |
| Give the communications confirmation that lifts the freeze of a serious incident | Lift such a freeze alone: the security confirmation must come from a security administrator or the Group CTO |

### Company marketing manager

| Must be able to                                                                 | Must not be able to                                                                      |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Create, edit and submit content                                                 | **Approve, reject or comment on an item if they wrote any version of it**, even one line |
| Approve and reject content written entirely by others; publish approved content | Manage accounts, roles or freezes                                                        |
| Read incidents                                                                  | Open or change an incident                                                               |

### Content creator

| Must be able to                                                            | Must not be able to                |
| -------------------------------------------------------------------------- | ---------------------------------- |
| Create, edit and submit content for their company                          | Review, approve, reject or publish |
| See the decision and the comments on their items; receive the notification | See people, reports or incidents   |

### Content reviewer

| Must be able to                                                  | Must not be able to                                            |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| See content; comment on a submitted item ("request corrections") | Approve or reject (the buttons are absent and the API refuses) |
|                                                                  | Create, edit or publish                                        |

### Publisher

| Must be able to                                                           | Must not be able to                                                                                |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| See content; publish an **approved** item to one of its approved accounts | Publish a draft, a rejected item, an older version, or to an account the item was not approved for |
| See the publication record                                                | Create, edit, review or approve                                                                    |

## Screens every role has (added 2026-11-25)

Do these as **each** role you test. Where a role is not allowed something, the screen says so in words; it never just shows nothing.

| Screen                    | Must be able to                                                                                                                                                                                                                                                                               | Must not be able to                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **My work**               | See what waits for this role (posts to decide on, own drafts and rejected posts, approved posts to publish, scheduled posts, assigned messages, open incidents, unread notifications); open each item on its own page from here; read "Nothing is waiting for you right now" when it is empty | See a count or an item of another company, or something the role cannot act on |
| **Notifications**         | See only their own list; filter by state, kind and company; search; mark one as read and mark all as read (the bell count drops); open what a notification is about                                                                                                                           | See another person's notifications                                             |
| **Roles and permissions** | Read the table "Role by permission", the per-role view and the fixed rules; see their own role marked "Your role"                                                                                                                                                                             | Change anything from this page                                                 |
| **My profile and access** | See their roles and what each lets them do and not do; with more than one role, choose one to work as (or all together); read the sign-in-again time; sign out (which also signs out of the single sign-on)                                                                                   | Switch to a role they do not hold                                              |
| **Publishing engine**     | See what is behind DCC, whether it can publish, and the governance rule; people who manage social accounts also see the engine channels and which DCC account each is linked to                                                                                                               | See the channel list without managing accounts (the page says who may)         |
| **Help and guides**       | Search the guides; read "How do I...", "How a post travels", "Words we use", "Keyboard" and "Something is wrong"; see "Your role can do this" or "Your role cannot do this" on each guide                                                                                                     | See a guide step marked as possible for a role that cannot do it               |
| **Search (Ctrl K)**       | Open the palette from anywhere, type a few letters of a screen, a company or an account, and jump to it                                                                                                                                                                                       | Find a company or an account they may not see                                  |
| **Every table**           | Search, filter, sort, choose columns, page, export what is shown as CSV; open a row on its own page (the address changes to `/<screen>/<id>`; Back returns); keep the chosen tab in the address (`?tab=`) so a refresh opens the same tab                                                     | Export or see rows of another company                                          |
| **Phone width (360 px)**  | Use every screen above with no sideways scrolling of the page; open and close the menu; a wide table scrolls on its own and can be reached with the keyboard                                                                                                                                  |                                                                                |

## One scenario for everyone together (30 minutes, the acceptance demo)

1. The creator of company A drafts a post for the company's page and submits it.
2. The reviewer comments: "change the date".
3. The creator edits (a new version) and submits again.
4. The marketing manager approves. (Try first with the creator's own account: refused with **403 "You do not have permission to do that."**. If the answer says "Cross-origin request refused" you have sent the call without the `Origin` header and have not tested the rule yet: see the seven things in the team test guide, section A.)
5. The publisher publishes. The item says published; the publication record shows who asked and who approved.
6. The company administrator freezes the company. The publisher tries a second approved post: refused.
7. The company administrator lifts the freeze (signs in again if asked). The post goes out.
8. The Group CTO opens the audit trail: every step above is there, with the right person and time, and the chain verifies.
9. The administrator of company B looks for the post by its address: "not found".

## Sign-off

UAT is passed when every script has no failure in the "must not" column, every "must" either passes or is marked "waits for
screen" with a task behind it, and the scenario runs from 1 to 9 without help. Avery and the Group marketing lead sign;
Dawit countersigns the security half.

## State on 2026-11-14

**Not run.** The rules in these scripts are enforced by the API and covered by automated tests; the scripts wait for the
screens (R-06) and the test server (D-04). The "must not" rules about another company, self-approval, frozen and archived
accounts were re-checked by automated attack tests on 2026-11-14.
