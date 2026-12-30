# Engine laptop: one checklist, in order

Taken from TWO-MACHINE-SETUP, the laptop brief and the hand-carry list, which hold the exact commands. **OWNER** means only the owner types or decides it. **No record shows that any step has been done on the laptop.**

## A. Bring

- [ ] The engine image `dcc-postiz-9e269eb4.tar.gz` (about 1.6 GB). It matches `operational-engine/ENGINE-PIN`. It is not saved yet: make it on the PC with `docker save dcc-postiz:9e269eb4 | gzip > dcc-postiz-9e269eb4.tar.gz`. Do not take the older files in `PLATFORM-FILES\engine-image\`.
- [ ] **OWNER:** GitHub sign-in on the laptop (both repositories are needed) and the Tailscale account.

## B. Prepare the laptop

- [ ] Run `probe-engine-host.ps1 -DataDrive C`. A FAIL stops here.
- [ ] Sleep: never. Lid close: do nothing. Fast startup: off. Keep it plugged in.
- [ ] **OWNER:** turn on BitLocker and keep the recovery key somewhere else.
- [ ] Install WSL2 with Ubuntu 24.04 (8 GB of memory) and Docker Engine inside it, not Docker Desktop.

## C. Start the engine

- [ ] Load the image and create `/opt/dcc-engine/postiz.env` with new random secrets.
- [ ] Start it, and add the task that starts it at logon.
- [ ] Install Tailscale. Set `ENGINE_BIND` to the laptop's private address. Allow port 4007 from the server's address only.
- [ ] **OWNER:** create the one engine administrator, close registration, copy the API key.

## D. Connect Bluesky

- [ ] **OWNER:** the **Group's** Bluesky account exists, its e-mail is verified, and two people can recover it. Every proof so far used the owner's private account.
- [ ] **OWNER:** make an app password named `DCC`, without access to messages, and type it into the engine's own box.
- [ ] Set up the nightly backup of the engine database and settings to another machine.

## E. Point the server at the laptop (OWNER says go)

- [ ] Production mode and two-factor sign-in are on **before** a real account is connected.
- [ ] **OWNER:** type the API key into the server's settings file. Then set `ENGINE_PROVIDER=postiz` and `POSTIZ_BASE_URL`.
- [ ] Set `DCC_ENGINE_PROVEN_NETWORKS=bluesky` in the same file and delete the old `DCC_ENGINE_ALLOW_UNVERIFIED` line. Without the list DCC does not start.

## F. The laptop-off test (must pass before go-live)

| Step                                                                                     | Expected                                                                                                |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1. Schedule a post for 20 minutes later, approve another one, then switch the laptop off | DCC still opens                                                                                         |
| 2. Wait six minutes                                                                      | A red banner says the engine cannot be reached. The account managers get one bell notice and one e-mail |
| 3. Publish the approved post                                                             | DCC says it was not confirmed. It does not say "Published"                                              |
| 4. Switch the laptop on and sign in. Touch nothing else                                  | The banner clears and one "back" notice arrives                                                         |
| 5. Press "Check with the engine"                                                         | Every post is settled. None was lost and none was sent twice. Look on Bluesky itself                    |
| 6. Repeat with the lid closed for 20 minutes                                             | The engine never stopped                                                                                |

Write the result, with times, in `docs/testing/results/`.

**If anything goes wrong:** set `ENGINE_PROVIDER=fake` on the server and restart `DCC-Backend`. Nothing more is sent.
