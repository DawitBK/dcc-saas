# The go-live gate

One command that says whether the first real network may be connected. It changes nothing and prints no value from your environment file.

```
npm run go-live:gate -- --env <path to the live .env.production> --public
```

Run it on the server, as the same user that runs DCC. `--public` also checks what a stranger sees from the public address; leave it out if the server cannot reach its own public address (it uses a hosts entry), and run `node scripts/deploy/verify-release.mjs --env <file> --public --go-live` from another machine instead.

Every line must be PASS. It stops being "advice" here: an ordinary `npm run preflight` only warns about these, the gate fails them.

| Check                                                                                        | Why it blocks go-live                                                                                      | Premortem |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------- |
| E-mail is configured and `DCC_NOTIFICATION_MAIL` is not `false`                              | An approver with DCC closed is otherwise never told a post waits, so approvals stall                       | PM-01     |
| `METRICS_TOKEN` is set                                                                       | Nothing can watch whether DCC is up                                                                        | PM-13     |
| `DCC_ENGINE_PROVEN_NETWORKS` names at least one network, and only ones with a recorded proof | DCC publishes only to networks a real post is proven on (decision D-40). The gate prints the list: read it | PM-04     |
| `DCC_REQUIRE_MFA` is not `false`                                                             | Two-factor sign-in is required for real accounts                                                           | PM-02     |
| `DCC_ENGINE_PRACTICE_CHANNELS` is not `true`                                                 | The practice network must not appear beside real accounts                                                  | PM-15     |
| Every migration in the release is applied (needs `--connect`, done by the gate)              | The server would run code that is behind the repository                                                    | PM-06     |
| `/api/docs` does not answer 200 on the public address                                        | The API documentation is not public                                                                        | PM-02     |
| The public address sends `Strict-Transport-Security`                                         | Browsers must keep using HTTPS                                                                             | PM-02     |
| Mirror files are refused                                                                     | `--go-live` cannot be combined with `--allow-mirror`                                                       | PM-02     |

A production file with `DCC_ENVIRONMENT=mirror` already fails the ordinary preflight; the gate adds nothing to that. While the live DCC runs as a mirror (owner decision 2026-11-30), the gate is expected to fail: that is the signal that the move to production mode, with two-factor sign-in, has not happened yet.

A leftover `DCC_ENGINE_ALLOW_UNVERIFIED` line is a warning, not a failure: DCC no longer reads it. Delete it.

What the gate cannot see is on the signed list in GO-LIVE-STATEMENT: the network's developer-app review, the support deputy, the signed approval matrix.

`DCC_TRUST_PROXY_HOPS` must not be more than 1 (added 2026-12-25). Only Apache adds the caller's address; with 2 a caller chooses the address that the audit trail records and the call limit counts. An ordinary preflight warns, the gate fails.
