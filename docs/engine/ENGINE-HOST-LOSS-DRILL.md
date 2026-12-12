# Engine host loss drill (run it once before go-live, then every quarter)

**Why** (premortem PM-03, PM-18): the engine host (the office laptop until the new servers arrive, decision D-37) holds the only copy of the networks' logins and is the only publisher. A laptop is lost, stolen, dies or is wiped. This drill proves that the Group recovers in a known time, and that a stolen laptop is not a stolen set of accounts. Time it; write the time down.

## What is protected, and where it lives

| Thing                                                    | Where                                                                                                     | Protected by                                                   | If lost                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| The networks' logins (tokens)                            | The engine's database on the host                                                                         | Drive encryption, a Windows password, no sharing of the laptop | Stolen: the owner **revokes** each account's app access at the network (step 2) |
| The engine settings and its API key                      | `postiz.env` on the host                                                                                  | The same; the key is also in DCC's live settings               | Rotate the API key in the engine and in DCC                                     |
| Nightly copies of the engine's database and `postiz.env` | **Not on the host**: the server's backup folder                                                           | The owner's weekly copy off the server                         | Needed to restore without pressing "allow" again                                |
| The engine image                                         | `PLATFORM-FILES\engine-image` on a developer PC, and the pinned commit in `operational-engine/ENGINE-PIN` | Git and the owner                                              | Rebuild from the pin (about 20 minutes)                                         |

## The nightly copy (set up once, proved by the drill)

On the host, from the DCC repository: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\backup-engine-host.ps1 -Destination <a folder on ANOTHER machine or the server's share>` (it dumps the engine and Temporal databases and copies `postiz.env`, writes a manifest, keeps the newest 14, never prints a secret; `-DryRun` checks everything and changes nothing). Register it nightly with `scripts\windows\register-engine-backup-task.ps1`. The destination must not be the host's own disk.

## The drill, in order

1. **Pretend the host is gone.** Switch the host off. Note the time. In DCC the red banner "The publishing engine cannot be reached" must appear within 10 minutes and the owner must get the mail. If not, PM-13 is not closed.
2. **If it was stolen (not just broken):** from any computer, revoke the app access of each connected account at its network (Facebook: Settings, Business integrations; LinkedIn: Settings, Permitted services; Bluesky: change the app password; X, YouTube and TikTok: their security pages). Rotate the engine API key later when the new host exists.
3. **Prepare a second machine** (a spare laptop or a VM with 16 GB): TWO-MACHINE-SETUP steps 1 to 9. Time this separately; it is the slow part.
4. **Restore the engine from the newest nightly copy:** the script `scripts\windows\restore-engine-host.ps1 -From <the dated folder>` (dry run until `-Execute`) loads the dump into the new engine and places `postiz.env`. Start the engine. The channels appear **connected** if the networks' tokens are still valid.
5. **Point DCC at the new host:** `POSTIZ_BASE_URL` (the new address) and, only if the key changed, `POSTIZ_API_KEY`, in the live settings, then restart `DCC-Backend`. The red banner clears within five minutes.
6. **Prove it:** a practice-channel post and one real post on a test account go out through DCC.
7. **If a restore is not possible** (no copy): press "allow" again for every account in the engine, then check each link in DCC (Social accounts). That is the slow path the nightly copy exists to avoid.
8. **Write the record:** `docs/testing/results/YYYY-MM-DD-ENGINE-HOST-LOSS-DRILL.md`: times for steps 1 to 6, what was missing, what was changed.

## Pass

The banner and mail came within 10 minutes; a restore from the nightly copy gave back connected channels without pressing "allow" again; DCC published through the new host; the whole recovery took less than the time the owner and the marketing lead agreed (write it here: ______).
