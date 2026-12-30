# Penetration test of DCC: scope for an external tester

**Status 2026-12-24: there is no record that a test was ordered.** This page can be sent as it is. Fill in the brackets first.

|                         |                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| System                  | DCC, a web portal where social media posts are written, approved and published                                        |
| Built with              | NestJS API, Next.js web app, PostgreSQL with row-level security, sign-in through the company's OpenID Connect service |
| Where to test           | [a test copy with practice data; the address is given privately]. **Never the live server**                           |
| When                    | [28 to 30 December 2026, or new dates]; retest within five working days of the fixes                                  |
| Accounts                | One per role (11 roles) in two companies, given privately                                                             |
| Contact during the test | [name and phone, given privately]                                                                                     |

## What we want answered

1. Can a person of one company see or change anything of another company?
2. Can anyone publish something that was not approved, or approve their own post?
3. Can a role do more than its permissions, through the API or by changing requests?
4. Can a session be stolen, fixed, replayed or kept after sign-out? Can the 15-minute sign-in rule be avoided?
5. Can an uploaded file, a post's text or a comment run code in someone's browser?
6. Can the audit trail be changed or avoided without the chain check noticing?
7. Does the link to the publishing engine leak its key or accept requests it should not?

## Not in scope

The live server, the company sign-in service itself, other company systems, the social networks, denial of service, tricking staff, and physical access.

## What we need back

A report with each finding, how to repeat it, its severity and a fix; a one-page summary for management; and a retest note. Delete our data within 30 days.

## The risk of going live without it

The team's own checks pass (company isolation, 11 roles, bad input, approval rules), but the people who built DCC also wrote those checks. **An unknown hole would let someone publish in the Group's name.** For a pilot of one company, one network and few users, the owner may accept that in writing, with a date for the test. It should not be accepted for more companies or networks.
