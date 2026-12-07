# Security policy

DCC controls an organisation's official social media accounts, so a security flaw here can become a public incident. Please treat it that way.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private "Report a vulnerability" button on this repository (Security tab). Include what you found, how to reproduce it, and what you think the impact is.

## What must never be committed

- Passwords, API keys, OAuth client secrets, signing or encryption keys, tokens, `.env` files.
- Social media account credentials of any kind. Accounts are connected through each network's own OAuth flow in the engine, never by sharing a password.
- Real personal data: names, emails, phone numbers, ID numbers.
- Real production hostnames, IP addresses, or server details.

If something sensitive is committed by mistake, tell the maintainer immediately. Removing it from the latest commit is **not enough**: it stays in history, so anything real must be treated as leaked and rotated.

## What the project already enforces

Authentication only through an OpenID Connect provider (authorization code with PKCE; DCC stores no passwords); server-side sessions; deny-by-default API; company isolation enforced in the database with row-level security and tested by attack; a hash-chained audit trail with tamper detection; secret scanning and a dependency audit in CI. See the [security standards](docs/security/SECURITY-STANDARDS.md), the [threat model](docs/security/THREAT-MODEL.md) and [tenancy and RLS](docs/security/TENANCY-AND-RLS.md).
